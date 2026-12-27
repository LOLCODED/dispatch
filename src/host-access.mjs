import { randomBytes } from 'node:crypto';
import { InputError } from './engine.mjs';
import { deviceName, digest, validPermissions } from './devices/grants.mjs';
import { pairPage } from './devices/pair-page.mjs';
import { PairCode, PairRequests } from './devices/pairing.mjs';

const cookie = '__Host-dispatch', askCookie = '__Host-dispatch-ask';
const lifetime = 30 * 86400, askLifetime = 600, seenEveryMs = 60_000;
const cookieField = (name, value, age) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
export const readCookie = (req, name) => req.headers.cookie?.split(/;\s*/).find(field => field.startsWith(name + '='))?.slice(name.length + 1);
const opensBrowser = access => access === 'full' || access === 'any';

export function hostOrigin(value) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== 'https:' || ![url.origin, url.origin + '/'].includes(value))
    throw new Error('Use a private HTTPS origin without a path, query or credentials.');
  return url;
}

const liveStream = (req, path) => req.method === 'GET' && /^\/api\/(terminals\/(?:stream|[a-f0-9-]+)|runs\/[a-f0-9-]+\/events)$/.test(path);

async function formBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new InputError('Use the pairing form.', 415);
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2048) throw new InputError('Pairing request too large.', 413);
  }
  return new URLSearchParams(text);
}

// Where a link to this device's own screen may lead: a named page, or one chat in the profile it belongs to.
const screenPages = Object.assign(Object.create(null), { devices: '/setup/devices', starter: '/?new=1', cli: '/sessions' });
const screenPage = show => { const chat = /^chat-([a-f0-9-]{36})$/.exec(show ?? ''); return chat ? `/chat/${chat[1]}` : screenPages[show]; };
const landing = req => { const { searchParams } = new URL(req.url, 'http://dispatch.invalid'); return { page: screenPage(searchParams.get('show')), profile: searchParams.get('profile') }; };

// Who may open this device's own screen, and the codes and requests with which any device joins it.

export class HostAccess {
  streams = new Map();
  codes = new PairCode();
  requests = new PairRequests();
  constructor(origin, db) {
    this.origin = hostOrigin(origin);
    db.exec('CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, origin TEXT, name TEXT, digest TEXT UNIQUE, expires INTEGER, seen INTEGER, owner TEXT)');
    this.find = db.prepare('SELECT id, expires, seen, owner FROM devices WHERE digest=? AND origin=? AND expires>?');
    this.list = db.prepare('SELECT id, name, expires, seen FROM devices WHERE origin=? AND expires>? AND owner IS NULL ORDER BY expires');
    this.save = db.prepare('INSERT INTO devices (id, origin, name, digest, expires, owner) VALUES (?,?,?,?,?,?)');
    this.remove = db.prepare('DELETE FROM devices WHERE origin=? AND id=?');
    this.ownedBy = db.prepare('SELECT id FROM devices WHERE owner=?');
    this.rename = db.prepare('UPDATE devices SET name=? WHERE origin=? AND id=?');
    this.touch = db.prepare('UPDATE devices SET seen=? WHERE id=?');
    db.prepare('DELETE FROM devices WHERE expires<=?').run(Date.now());
  }

  get unattended() { return Boolean(this.sync?.unattended); }
  get attended() { return this.list.all(this.origin.origin, Date.now()).length > 0; }
  newToken() { return randomBytes(32).toString('base64url'); }
  addBrowser(name, tokenDigest, owner = null) { this.save.run(randomBytes(8).toString('hex'), this.origin.origin, name, tokenDigest, Date.now() + lifetime * 1000, owner); }
  browser(token) { return token && this.find.get(digest(token), this.origin.origin, Date.now()); }

  // Only the host operator, a signed-in browser and a computer that may manage devices reach this.
  control({ action, id, name, access, forName }) {
    const actions = {
      pair: () => this.issueCode(access ?? 'any', forName),
      devices: () => [...this.list.all(this.origin.origin, Date.now()).map(device => ({ ...device, access: 'full', kind: 'browser' })), ...(this.sync?.listed() ?? [])],
      requests: () => this.requests.list(),
      approve: () => this.approve(id, access),
      decline: () => { this.requests.decline(id); return { declined: true }; },
      revoke: () => this.revoke(id),
      rename: () => this.renameDevice(id, name),
      access: () => this.setAccess(id, access),
    };
    if (!Object.hasOwn(actions, action)) throw new InputError('Choose a device action.');
    return actions[action]();
  }

  // A computer that manages this device opens its screen without a second approval. That sign-in belongs to the computer
  // and ends with it, so one computer is never listed twice.
  screenFor({ id, name }, show, profile) {
    const { code } = this.codes.issue('full', id), chat = String(show).startsWith('chat-') && profile;
    const page = screenPage(show) ? `?${new URLSearchParams({ show, ...(chat && { profile }) })}` : '';
    return { link: `${this.origin.origin}/pair${page}#${new URLSearchParams({ code, name, open: 1 })}` };
  }
  closeScreens(owner) { for (const { id } of this.ownedBy.all(owner)) this.removeBrowser(id); this.closeStreams(owner); }
  closeStreams(id) { for (const [res, device] of this.streams) if (device === id) res.end(); }

  issueCode(access, forName) {
    const allowed = opensBrowser(access) ? access : validPermissions(access), { code, expires } = this.codes.issue(allowed), name = deviceName(forName);
    const link = opensBrowser(access) ? { link: `${this.origin.origin}/pair#${new URLSearchParams({ code, ...(name && { name }) })}` } : {};
    return { origin: this.origin.origin, code, expires, access: allowed, ...link };
  }

  approve(id, access) {
    const browser = this.requests.take(id).kind === 'browser', allowed = browser ? null : validPermissions(access);
    if (browser && access !== 'full') throw new InputError('A browser that opens this device gets full access. Approve that, or decline.');
    const request = this.requests.approve(id);
    if (browser) this.addBrowser(request.name, request.tokenDigest);
    else this.sync.admit(request, allowed);
    return { approved: true };
  }

  revoke(id) {
    if (typeof id !== 'string') throw new InputError('Choose a device.');
    if (!this.sync?.revoke(id) && !this.removeBrowser(id)) throw new InputError('Unknown device.', 404);
    return { revoked: true };
  }
  removeBrowser(id) {
    const { changes } = this.remove.run(this.origin.origin, id);
    this.closeStreams(id);
    return changes > 0;
  }

  renameDevice(id, value) {
    const name = deviceName(value);
    if (!name) throw new InputError('Name this device, up to 60 characters.');
    if (!this.sync?.grants.change(id, { name }) && !this.rename.run(name, this.origin.origin, id).changes) throw new InputError('Unknown device.', 404);
    return { renamed: true };
  }

  setAccess(id, access) {
    if (!this.sync?.setAccess(id, validPermissions(access))) throw new InputError('A browser always has full access. Remove it instead.', 409);
    return { changed: true };
  }

  async pairWithCode(req, res, shown) {
    const form = await formBody(req), found = this.codes.redeem(form.get('code') ?? '', form.get('name') ?? '', opensBrowser);
    if (!found) return pairPage(res, { problem: 'That code is invalid or expired. Check the name, or get a new code.', name: form.get('name'), code: true, unattended: this.unattended });
    const token = this.newToken();
    this.addBrowser(found.name, digest(token), found.owner);
    this.signIn(res, token, shown);
  }

  async ask(req, res) {
    const form = await formBody(req), secret = this.newToken();
    try {
      const { number, name } = this.requests.ask({ name: form.get('name'), kind: 'browser', tokenDigest: digest(secret) });
      pairPage(res, { number, name, cookies: [cookieField(askCookie, secret, askLifetime)] });
    } catch (error) {
      if (!error.status) throw error;
      pairPage(res, { problem: error.message, name: form.get('name') });
    }
  }

  // The browser holds only its own secret. Once an owner approves, that same secret becomes its sign-in.
  waitingPage(req, res) {
    const secret = readCookie(req, askCookie);
    if (!secret) return pairPage(res, { unattended: this.unattended });
    if (this.browser(secret)) return this.signIn(res, secret);
    const request = this.requests.find(digest(secret));
    if (request?.state === 'waiting') return pairPage(res, { number: request.number, name: request.name });
    const problem = request ? 'That request was declined.' : 'That request expired. Ask again when you have the other device at hand.';
    pairPage(res, { problem, cookies: [cookieField(askCookie, '', 0)] });
  }

  signIn(res, token, { page, profile } = {}) { this.redirect(res, [cookieField(cookie, token, lifetime), cookieField(askCookie, '', 0), ...this.chosen(page, profile)], page); }
  chosen(page, profile) { return page && profile && this.sync?.kept().some(({ id }) => id === profile) ? [this.sync.choice(profile)] : []; }
  signOut(res) { this.redirect(res, [cookieField(cookie, '', 0)]); }
  redirect(res, cookies, location = '/') {
    res.writeHead(303, { Location: location, 'Set-Cookie': cookies });
    res.end();
  }

  async pairing(req, res, path) {
    if (path === '/pair') await this.pairWithCode(req, res, landing(req));
    else if (path === '/pair/ask') await this.ask(req, res);
    else this.redirect(res, [cookieField(askCookie, '', 0)], '/pair');
  }

  async authorize(req, res, path) {
    if (req.headers.host !== this.origin.host || (req.method !== 'GET' || req.headers.origin) && req.headers.origin !== this.origin.origin)
      throw new InputError('Untrusted host or origin.', 403);
    if (req.method === 'POST' && ['/pair', '/pair/ask', '/pair/cancel'].includes(path)) { await this.pairing(req, res, path); return false; }
    const device = this.browser(readCookie(req, cookie));
    if (!device) {
      if (req.method === 'GET' && req.headers.accept?.includes('text/html') && !path.startsWith('/api/')) {
        this.waitingPage(req, res);
        return false;
      }
      res.setHeader('X-Dispatch-Pair', 'required');
      throw new InputError('Pair this device to connect.', 401);
    }
    if (path === '/pair' && req.method === 'GET') { const { page, profile } = landing(req); this.redirect(res, this.chosen(page, profile), page); return false; }
    if (path === '/disconnect' && req.method === 'POST') {
      this.revoke(device.id);
      this.signOut(res);
      return false;
    }
    if (!device.seen || Date.now() - device.seen > seenEveryMs) this.touch.run(Date.now(), device.id);
    return this.follow(req, res, path, device);
  }

  // Live streams end with the pairing that opened them.
  follow(req, res, path, device) {
    if (!liveStream(req, path)) return true;
    this.streams.set(res, device.id);
    let timer;
    const expire = () => {
      const remaining = device.expires - Date.now();
      if (remaining <= 0) res.end();
      else timer = setTimeout(expire, Math.min(remaining, 2 ** 31 - 1)).unref();
    };
    res.once('close', () => { this.streams.delete(res); clearTimeout(timer); });
    expire();
    return !res.writableEnded;
  }
}
