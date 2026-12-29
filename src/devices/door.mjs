import { mkdirSync, renameSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from '../engine.mjs';
import { HostAccess, hostOrigin, readCookie } from '../host-access.mjs';
import { syncVersion } from '../sync/keeper.mjs';
import { updateHere } from '../updates/device-updates.mjs';
import { appProfiles } from './app-profiles.mjs';
import { addProfile, dropProfile, freeName, primaryId, saveCatalog } from './catalog.mjs';
import { Calls } from './calls.mjs';
import { deviceName, digest, Grants, permissions } from './grants.mjs';
import { whoami } from './network.mjs';

const onlineMs = 30_000, checkMs = 20_000, chosenCookie = '__Host-dispatch-profile';
const positionsIn = query => ({ since: Number(query.get('since') ?? 0), seen: query.get('seen'), ...(query.has('sent') && { sent: Number(query.get('sent')), sentMark: query.get('sentMark') }) });
const forProfile = new Set(['push', 'changes', 'erase', 'slot']), forRuns = new Set(['run', 'runs', 'command', 'diff', 'file']);
export const visits = '/api/sync/there/';
const readable = /^\/api\/conversations(?:\/(?:cli\/)?[\w-]+)?$/;
const closed = /^\/api\/(?:sync|host|keeper|door|devices|desktop)(?:\/|$)/;
const bearer = req => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
const refused = 'This device has not been allowed to do that.';

// The one way into this device for others. It knows each of them, what they may do and which profile's service answers.
// It exists once per device, in the first service, whichever profiles are open.
export class Door {
  access = null;
  problem = null;
  stopped = false;
  constructor({ device, profiles, keeper, updates, send = fetch, headless = false }) {
    Object.assign(this, { device, profiles, keeper, updates, send, headless });
    mkdirSync(device.root, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(device.root, 'device.db'));
    this.grants = new Grants(this.db);
    this.calls = new Calls({ known: id => this.grants.get(id) });
  }

  open(address) {
    this.access = new HostAccess(address, this.db);
    this.access.sync = this;
  }
  close() {
    for (const res of this.access?.streams.keys() ?? []) res.end();
    this.access = null;
  }
  receives(req) { return Boolean(this.access) && req.headers.host === this.access.origin.host; }

  kept() { return appProfiles(this.device.root).filter(profile => !profile.keptOn); }
  // With every profile kept on other devices, the first one here still runs what others send to this one.
  main() { return (this.kept()[0] ?? appProfiles(this.device.root)[0])?.id ?? null; }
  service(id) { return id === primaryId ? this.keeper : { perform: (device, action, data) => this.profiles.call(id, `/api/keeper/${action}`, { device, data }) }; }
  online({ seen }) { return Boolean(seen && Date.now() - seen < onlineMs); }

  listed() {
    const names = new Map(this.kept().map(profile => [profile.id, profile.name]));
    return this.grants.list().map(device => {
      const access = device.access.filter(item => permissions.includes(item) || names.has(item));
      return { ...device, access, profiles: access.filter(item => names.has(item)).map(item => names.get(item)), online: this.online(device), kind: 'computer' };
    });
  }

  revoke(id) {
    const removed = this.grants.revoke(id);
    if (removed) { this.access?.closeScreens(id); this.stopRuns(id); }
    return removed;
  }
  setAccess(id, access) {
    const changed = this.grants.change(id, { access });
    if (changed && !access.includes('manage')) this.access?.closeScreens(id);
    if (changed && !access.includes('run')) this.stopRuns(id);
    return changed;
  }
  stopRuns(id) {
    for (const profile of this.kept().filter(item => item.id === primaryId || this.profiles.running([item.id]).length)) Promise.resolve(this.service(profile.id).perform({ id, access: [] }, 'forget', {})).catch(error => console.error('Stopping chats of a removed device:', error.message));
  }

  // A code from this device's own terminal names no access: whoever reads it there already owns the device.
  pair({ code, name, instead }) {
    const found = this.access.codes.redeem(code, name, access => access !== 'full');
    if (!found) throw new InputError('That code is invalid or expired. Get a new one on the other device.', 403);
    this.access.requests.withdraw(instead);
    const token = this.access.newToken(), access = found.access === 'any' ? [...this.kept().map(({ id }) => id), 'run', 'manage'] : found.access;
    return { id: this.grants.add({ name: found.name, tokenDigest: digest(token), access }).id, token };
  }
  // A server nobody is connected to yet: no one could approve a request, so only a code from its terminal helps.
  get unattended() { return this.headless && !this.access.attended && !this.grants.list().some(device => device.access.includes('manage')); }
  ask({ name, tokenDigest, wants }) {
    const { number, expires } = this.access.requests.ask({ name, tokenDigest, wants, kind: 'computer' });
    return { number, expires, device: this.device.name, unattended: this.unattended };
  }
  admit({ name, tokenDigest }, access) { return this.grants.add({ name, tokenDigest, access }); }

  // Says only what the asker already knows until someone approves.
  asked(req) {
    const token = bearer(req), device = this.grants.find(token);
    if (device) return { state: 'approved', id: device.id };
    return { state: (token && this.access.requests.find(digest(token))?.state) ?? 'expired' };
  }

  // Someone who reaches this address learns its name, so it can be picked from a list.
  whoami() { return { id: this.device.id, name: this.device.name, staysOn: this.device.staysOn, version: syncVersion }; }

  // Work goes wrong in any running profile. Signing in from another device reaches only its home profile, so only that one says what is missing.
  async needs(device, home) {
    const kept = this.kept().filter(({ id }) => id === primaryId || this.profiles.running([id]).length), named = this.kept().length > 1;
    const lists = await Promise.all(kept.map(({ id, name }) => { const placed = item => ({ ...item, profile: id, near: id === home, ...(named && { profileName: name }) }); return Promise.resolve(this.service(id).perform(device, 'needs', {})).then(({ broken, missing, asking }) => ({ broken: broken.map(placed), asking: asking.map(placed), missing: id === home ? missing.map(item => ({ ...item, profile: id })) : [] }), () => ({ broken: [], missing: [], asking: [] })); }));
    return { broken: lists.flatMap(({ broken }) => broken), asking: lists.flatMap(({ asking }) => asking), missing: lists.flatMap(({ missing }) => missing) };
  }
  async hello(device, profile, { made, device: from } = {}) {
    this.heard?.(from);
    this.grants.touch.run(Date.now(), device.id);
    const has = item => device.access.includes(item), main = this.main(), home = this.homeOf(device, profile);
    return {
      version: syncVersion, me: { id: device.id, name: device.name, access: device.access.filter(item => permissions.includes(item)) },
      server: { pages: true, once: true, device: this.device.id, name: this.device.name, staysOn: this.device.staysOn, account: this.device.account, runs: this.device.runs, ...(has('run') && main && await this.service(main).perform(device, 'describe', {})), ...(has('manage') && { needs: await this.needs(device, home) }), ...(has('manage') && home && { jobs: await this.service(home).perform({ ...device, access: ['manage'] }, 'jobs', {}), terminals: await this.service(home).perform({ ...device, access: ['manage'] }, 'terminals', {}) }) },
      profiles: this.kept().filter(({ id }) => has(id)).map(({ id, name, detail }) => ({ id, name, detail })), calls: this.calls.forDevice(device.id),
      ...(has('manage') && { update: this.updates?.status() ?? null, asks: this.access.requests.list(), ...(made?.length && home && { made: await this.service(home).perform({ ...device, access: ['manage'] }, 'made', { ids: made }) }) }),
    };
  }

  openOn(profile) { return this.grants.opened(profile).map(item => { const online = this.online(item); return { ...item, online, seen: online ? null : item.seen }; }); }
  async meet(device, profile) {
    this.grants.markOpened.run(device.id, this.mayOpen(device, profile), Date.now());
    return { me: { id: device.id, name: device.name, access: device.access.filter(item => permissions.includes(item)) }, server: { name: this.device.name }, stored: await this.service(profile).perform({ ...device, access: ['profile'] }, 'stored', {}), openOn: this.openOn(profile) };
  }

  mayOpen(device, id) {
    if (!device.access.includes(id)) throw new InputError(refused, 403);
    if (this.kept().some(profile => profile.id === id)) return id;
    const moved = appProfiles(this.device.root).find(profile => profile.id === id);
    throw new InputError(moved ? `${moved.name} is now kept on ${hostOrigin(moved.keptOn).host}. Connect to that device to open it.` : `This profile is no longer kept on ${this.device.name}.`, 409);
  }
  // Which other devices are connected is only for those that manage this one, and so is asking them something through it.
  neighbours(device) {
    this.need(device, 'manage');
    return this.grants.list().filter(({ id }) => id !== device.id).map(item => ({ id: item.id, name: item.name, online: this.online(item) }));
  }
  // One device that connected again at another address of this one, as its two tokens show, goes on as what it was, with what it was given now.
  inherit(device, { token }) {
    const before = this.grants.find(typeof token === 'string' ? token : null);
    if (!before || before.id === device.id) return { id: device.id };
    this.grants.replace(before.id, device.id);
    this.access.closeScreens(device.id);
    return { id: before.id };
  }
  need(device, permission) { if (!device.access.includes(permission)) throw new InputError(refused, 403); }

  rename(device, { name }) {
    const label = deviceName(name);
    if (!label) throw new InputError('Name this device, up to 60 characters.');
    this.grants.change(device.id, { name: label });
    return { name: label };
  }

  // Takes in a profile another device kept until now. It fills it with what it has right after this.
  async take(device, { id, name }) {
    this.need(device, 'manage');
    const unused = await this.fillUnused(device, { id, name });
    if (unused) return unused;
    const catalog = this.profiles.catalog, added = addProfile(catalog, { name: freeName(catalog, deviceName(name)) });
    saveCatalog(this.device.root, added.catalog);
    try { await this.service(added.profile.id).perform({ ...device, access: ['profile'] }, 'offer', { id, name: added.profile.name }); } catch (error) {
      saveCatalog(this.device.root, { ...this.profiles.catalog, profiles: this.profiles.catalog.profiles.filter(profile => profile.id !== added.profile.id) });
      throw error;
    }
    return this.opensNow(device, added.profile.id);
  }
  opensNow(device, profile) {
    this.grants.change(device.id, { access: [...new Set([...device.access, profile])] });
    return { profile };
  }
  // The empty profile a new device starts with becomes the one that arrives, if it has the same name.
  async fillUnused(device, { id, name }) {
    const empty = this.kept().find(profile => profile.empty && profile.name === name && !this.grants.opened(profile.id).length);
    const taken = empty && await this.service(empty.id).perform({ ...device, access: ['profile'] }, 'offer', { id, name });
    return taken?.id === id ? this.opensNow(device, empty.id) : null;
  }

  // Gives a profile up to a device that already has all of it. Its folder is set apart here, never erased.
  async release(device, id) {
    this.need(device, 'manage');
    this.mayOpen(device, id);
    if (!this.headless || id === primaryId) throw new InputError(`Open this profile on ${this.device.name} itself and move it from there.`, 409);
    const { running, terminals, unsaved } = await this.profiles.call(id, '/api/keeper/report', {});
    if (running.length || terminals.length) throw new InputError(`Something in this profile is still running on ${this.device.name}. Stop it first.`, 409);
    if (unsaved.length) throw new InputError(`${this.device.name} has work in this profile that was not pushed: ${unsaved.map(item => item.branch ?? item.repository).slice(0, 5).join(', ')}. Push or remove it first.`, 409);
    await this.profiles.stopFor(id, () => this.setApart(id));
    return { released: true };
  }
  setApart(id) {
    const { root } = this.device, { catalog } = this.profiles, last = this.kept().length < 2, name = catalog.profiles.find(profile => profile.id === id).name;
    const next = last ? addProfile(catalog, { name: freeName(catalog, 'Personal') }).catalog : catalog, folder = join(root, 'Moved profiles');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    renameSync(this.profiles.folder(id), join(folder, `${name.replace(/[^\p{L}\p{N} _-]/gu, '')} ${new Date().toISOString().slice(0, 19).replaceAll(':', '-')} ${id.slice(0, 8)}`));
    saveCatalog(root, dropProfile(next, id));
  }

  homeOf(device, profile) { return profile && device.access.includes(profile) && this.kept().some(item => item.id === profile) ? profile : this.main(); }

  // A chat of a profile kept here runs in that profile. Any other runs in this device's first one.
  runner(device, profile) {
    this.need(device, 'run');
    const id = this.homeOf(device, profile);
    if (!id) throw new InputError(`${this.device.name} has no profile that can run chats.`, 409);
    return { id, as: { ...device, access: id === profile ? ['profile', 'run'] : ['run'] } };
  }

  perform(device, action, data, profile) {
    if (forProfile.has(action)) return this.service(this.mayOpen(device, profile)).perform({ ...device, access: ['profile', ...device.access.filter(item => item === 'run')] }, action, data);
    if (forRuns.has(action)) { const { id, as } = this.runner(device, profile); return this.service(id).perform(as, action, data); }
    if (action === 'repository') { this.need(device, 'run'); return this.service(this.mayOpen(device, profile)).perform({ ...device, access: ['profile', ...device.access.filter(item => ['run', 'manage'].includes(item))] }, action, data); }
    if (action === 'connection') { this.need(device, 'manage'); const { id, as } = this.runner(device, profile); return this.service(id).perform({ ...as, access: [...as.access, 'manage'] }, action, data); }
    const actions = {
      hello: () => this.hello(device, profile, data), meet: () => this.meet(device, profile), rename: () => this.rename(device, data), leave: () => ({ left: this.revoke(device.id) }),
      neighbours: () => this.neighbours(device), inherit: () => this.inherit(device, data), answer: () => this.calls.answer(device, data), called: () => this.calls.read(device, data),
      call: () => { this.need(device, 'manage'); return this.calls.place(device, data); },
      take: () => this.take(device, data), release: () => this.release(device, profile),
      update: () => { this.need(device, 'manage'); return updateHere(this.updates, data); },
      devices: () => { this.need(device, 'manage'); return data.action === 'screen' ? this.screen(device, data.show, profile) : this.access.control(data); },
    };
    if (!Object.hasOwn(actions, action)) throw new InputError('Not found', 404);
    return actions[action]();
  }

  // A chat opens in the profile that has it, whichever one the other device shows.
  async screen(device, show, profile) {
    const [, chat] = /^chat-([\w-]+)$/.exec(show) ?? [];
    return this.access.screenFor(device, show, chat && await this.chats?.holder(chat) || this.homeOf(device, profile));
  }

  // A device that may manage this one opens a chat's own page here. It gets what its screen here would show, and nothing
  // about devices. One that may only read gets the words of the chats, already without secrets, and nothing else.
  visit(req, res, url) {
    if (req.headers.origin !== undefined) throw new InputError('Untrusted host or origin.', 403);
    const device = this.grants.find(bearer(req)), path = url.pathname.slice(visits.length - 1);
    if (!device) throw new InputError('This device is no longer connected. Connect it again.', 401);
    if (!(req.method === 'GET' && readable.test(path) && device.access.includes('read'))) this.need(device, 'manage');
    if (!['GET', 'POST'].includes(req.method) || !path.startsWith('/api/') || closed.test(path)) throw new InputError('Not found', 404);
    this.access.streams.set(res, device.id);
    res.once('close', () => this.access?.streams.delete(res));
    return { path: path + url.search, profile: this.homeOf(device, req.headers['x-dispatch-profile']) };
  }

  // Browsers never call this address, so a request that names an origin is refused.
  async handle(req, url, readBody) {
    if (req.headers.origin !== undefined) throw new InputError('Untrusted host or origin.', 403);
    const action = url.pathname.slice('/api/sync/'.length), get = req.method === 'GET';
    if (get && action === 'whoami') return this.whoami();
    if (!get && action === 'pair') return this.pair(await readBody(req));
    if (!get && action === 'ask') return this.ask(await readBody(req, 2048));
    if (get && action === 'asked') return this.asked(req);
    const device = this.grants.find(bearer(req));
    if (!device) throw new InputError('This device is no longer connected. Connect it again.', 401);
    if (!['GET', 'POST'].includes(req.method) || get !== (action === 'changes')) throw new InputError('Not found', 404);
    return this.perform(device, action, get ? positionsIn(url.searchParams) : await readBody(req, 8_000_000), req.headers['x-dispatch-profile']);
  }

  // What the services of this device's other profiles ask of its door.
  status() { return { asks: this.access?.requests.list() ?? [], problem: this.problem, openOn: Object.fromEntries(this.kept().map(({ id }) => [id, this.openOn(id)])) }; }
  control(action, data) {
    if (action === 'status') return this.status();
    if (action === 'share') return this.share(data);
    if (action !== 'manage') throw new InputError('Not found', 404);
    if (!this.access) throw new InputError('This computer is not open to other devices.', 409);
    return this.access.control(data);
  }

  async start() {
    if (!this.device.reachable) return;
    this.open(this.device.address);
    if (!this.headless) await this.listen(this.device.port).then(() => { this.problem = null; }, error => { this.problem = `Other devices cannot connect: port ${this.device.port} is in use (${error.code}).`; });
  }
  stop() { this.stopped = true; this.unlisten?.(); this.db.close(); }

  // Turned on only once this very computer answers at that address, so a mistake shows here and not on the other device.
  async share({ on, address }) {
    if (this.headless) throw new InputError('This device exists to be reached. Stop it to close it.', 409);
    this.unlisten?.();
    this.close();
    if (!on) { this.device.update({ reach: 'off' }); return { on: false }; }
    let origin;
    try { origin = hostOrigin(String(address ?? '').trim()).origin; } catch (error) { throw new InputError(error.message); }
    try {
      this.open(origin);
      await this.listen(this.device.port).catch(error => { throw new InputError(`Port ${this.device.port} is in use (${error.code}). Close what uses it, then try again.`, 409); });
      const found = await whoami(origin, { send: this.send, timeoutMs: checkMs });
      if (found?.id !== this.device.id) throw new InputError(found ? `${hostOrigin(origin).host} belongs to ${found.name}, not to this computer.` : `Nothing answers at ${hostOrigin(origin).host} yet. Run the command first, then try again. The first time can take a minute.`, 409);
    } catch (error) { this.unlisten?.(); this.close(); await this.start(); throw error; }
    this.device.update({ reach: 'on', address: origin });
    return { on: true };
  }

  // A browser sees one profile at a time: the one it chose, or this device's first.
  screenOf(req) {
    const chosen = readCookie(req, chosenCookie), kept = this.kept();
    return kept.find(profile => profile.id === chosen)?.id ?? kept[0]?.id ?? primaryId;
  }
  choose(res, id) {
    if (!this.kept().some(profile => profile.id === id)) throw new InputError('This profile is no longer kept here.', 404);
    res.setHeader('Set-Cookie', this.choice(id));
  }
  choice(id) { return `${chosenCookie}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${365 * 86400}`; }
  async relay(id, req, res) {
    const { port, token } = await this.profiles.ensure(id), { host, origin, cookie, authorization, connection, ...headers } = req.headers;
    const forward = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: { ...headers, host: `127.0.0.1:${port}`, 'x-dispatch-away': '1', authorization: `Basic ${Buffer.from(`desktop:${token}`).toString('base64')}` } }, reply => {
      const { connection: _, ...fields } = reply.headers;
      res.writeHead(reply.statusCode, fields);
      reply.pipe(res);
    });
    forward.on('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end('{"error":"That profile stopped answering. Try again."}'); } });
    res.once('close', () => forward.destroy());
    req.pipe(forward);
  }
}

// Reaches the door from any profile's service on this computer.
export class DoorLink {
  known = { asks: [], openOn: {}, problem: null };
  readAt = 0;
  constructor({ device, profiles, door }) { Object.assign(this, { device, profiles, door }); }
  async call(action, data = {}) {
    if (this.door) return this.door.control(action, data);
    try { return await this.profiles.call(primaryId, `/api/door/${action}`, data); } finally { if (action !== 'status') this.readAt = 0; }
  }
  async status() {
    if (!this.device.reachable) return { asks: [], openOn: {}, problem: null };
    if (this.door) return this.door.status();
    if (Date.now() - this.readAt > 500) {
      this.readAt = Date.now();
      this.known = await this.call('status').catch(error => ({ ...this.known, problem: error.message }));
    }
    return this.known;
  }
}
