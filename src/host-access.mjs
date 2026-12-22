import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InputError } from './engine.mjs';

const cookie = '__Host-dispatch';
const lifetime = 30 * 86400;
const digest = value => createHash('sha256').update(value).digest('hex');

export function hostOrigin(value) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== 'https:' || ![url.origin, url.origin + '/'].includes(value))
    throw new Error('Use a private HTTPS origin without a path, query or credentials.');
  return url;
}

function pairPage(res, error = false) {
  const logo = readFileSync(new URL('../docs/assets/dispatch-logo.svg', import.meta.url), 'utf8');
  res.writeHead(error ? 403 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    // Keep Origin on the same-site form submission for the server's write check.
    'Referrer-Policy': 'same-origin',
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pair this device · dispatch</title><style>
  :root{color-scheme:light dark;--bg:#f1f2eb;--fg:#202718;--muted:#596252;--line:#c8cbbc;--accent:#628600}
  @media(prefers-color-scheme:dark){:root{--bg:#171918;--fg:#eeefe9;--muted:#afb4ac;--line:#41453e;--accent:#d3f66b}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}
  form{width:min(25rem,100%);padding:24px}header{display:flex;align-items:center;font-size:21px;font-weight:750;letter-spacing:-1px;margin-bottom:46px}
  svg{width:31px;margin-right:9px}span{color:var(--accent)}h1{font-size:26px;letter-spacing:-.9px;margin:0}p{margin:8px 0 22px;color:var(--muted);font-size:14px}
  code{color:var(--fg)}label{font-size:14px;font-weight:550}input,button{width:100%;min-height:44px;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit}
  input{margin:6px 0 16px;font-size:16px}input:focus{outline:none;border-color:var(--muted)}button{background:#d3f66b;color:#202718;border:none;font-weight:650;margin-top:4px;cursor:pointer}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  </style><form method="post" action="/pair"><header>${logo}dispatch<span>.</span></header>
  <h1>Pair this device</h1><p>Run <code>npm run host -- pair</code> on your server. The code works once and expires in 10 minutes.</p>
  ${error ? '<p role="alert">That code is invalid or expired. Check the device name and try a fresh code.</p>' : ''}
  <label>Device name<input name="name" required maxlength="60" autocomplete="off" placeholder="My laptop"></label>
  <label>Pairing code<input name="code" type="password" autocomplete="one-time-code" required maxlength="64" spellcheck="false"></label>
  <button>Pair device</button><p>Only pair a trusted device. It will have full access to this Dispatch server for 30 days.</p></form></html>`);
}

// One private environment per host. Only the host operator can issue a pairing code.
export class HostAccess {
  streams = new Map();
  constructor(origin, db) {
    this.origin = hostOrigin(origin);
    db.exec('CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, origin TEXT, name TEXT, digest TEXT UNIQUE, expires INTEGER)');
    this.find = db.prepare('SELECT id, expires FROM devices WHERE digest=? AND origin=? AND expires>?');
    this.list = db.prepare('SELECT id, name, expires FROM devices WHERE origin=? AND expires>? ORDER BY expires');
    this.save = db.prepare('INSERT INTO devices VALUES (?,?,?,?,?)');
    this.remove = db.prepare('DELETE FROM devices WHERE origin=? AND id=?');
    db.prepare('DELETE FROM devices WHERE expires<=?').run(Date.now());
  }
  // A code works once, for a browser or a syncing device. Returns the accepted device name.
  redeem(code, value) {
    const name = typeof value === 'string' ? value.trim() : '', pending = this.pending;
    if (!name || name.length > 60 || /\p{C}/u.test(name) || !pending || pending.expires <= Date.now() ||
      pending.attempts-- <= 0 || typeof code !== 'string' || pending.code !== code.trim()) return null;
    this.pending = null;
    return name;
  }
  control({ action, id }) {
    if (action === 'pair') {
      const code = randomBytes(12).toString('base64url');
      this.pending = { code, expires: Date.now() + 600000, attempts: 10 };
      return { origin: this.origin.origin, code, expires: this.pending.expires };
    }
    if (action === 'devices') return [...this.list.all(this.origin.origin, Date.now()), ...(this.sync?.devices() ?? [])];
    if (action === 'revoke' && typeof id === 'string') {
      if (this.sync?.revoke(id)) return { revoked: true };
      if (!this.remove.run(this.origin.origin, id).changes) throw new InputError('Unknown device.', 404);
      for (const [res, device] of this.streams) if (device === id) res.end();
      return { revoked: true };
    }
    throw new InputError('Choose pair, devices or revoke.');
  }
  async pair(req, res) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new InputError('Use the pairing form.', 415);
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 2048) throw new InputError('Pairing request too large.', 413);
    }
    const form = new URLSearchParams(text), name = this.redeem(form.get('code') ?? '', form.get('name') ?? '');
    if (!name) return pairPage(res, true);
    const token = randomBytes(32).toString('base64url');
    this.save.run(randomBytes(8).toString('hex'), this.origin.origin, name, digest(token), Date.now() + lifetime * 1000);
    this.redirect(res, token);
  }
  redirect(res, value) {
    res.writeHead(303, { Location: '/', 'Set-Cookie': `${cookie}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${value ? lifetime : 0}` });
    res.end();
  }
  async authorize(req, res, path) {
    if (req.headers.host !== this.origin.host || (req.method !== 'GET' || req.headers.origin) && req.headers.origin !== this.origin.origin)
      throw new InputError('Untrusted host or origin.', 403);
    if (path === '/pair' && req.method === 'POST') { await this.pair(req, res); return false; }
    const token = req.headers.cookie?.split(/;\s*/).find(s => s.startsWith(cookie + '='))?.slice(cookie.length + 1);
    const device = token && this.find.get(digest(token), this.origin.origin, Date.now());
    if (!device) {
      if (req.method === 'GET' && req.headers.accept?.includes('text/html') && !path.startsWith('/api/')) {
        pairPage(res);
        return false;
      }
      res.setHeader('X-Dispatch-Pair', 'required');
      throw new InputError('Pair this device to connect.', 401);
    }
    if (path === '/disconnect' && req.method === 'POST') {
      this.control({ action: 'revoke', id: device.id });
      this.redirect(res, '');
      return false;
    }
    if (req.method === 'GET' && /^\/api\/(terminals\/(?:stream|[a-f0-9-]+)|runs\/[a-f0-9-]+\/events)$/.test(path)) {
      this.streams.set(res, device.id);
      let timer;
      const expire = () => {
        const remaining = device.expires - Date.now();
        if (remaining <= 0) res.end();
        else timer = setTimeout(expire, Math.min(remaining, 2 ** 31 - 1)).unref();
      };
      res.once('close', () => { this.streams.delete(res); clearTimeout(timer); });
      expire();
      if (res.writableEnded) return false;
    }
    return true;
  }
}
