import { createHash, randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { validRecord } from './records.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const pageSize = 200, maxAheadMs = 300_000;

// Devices that sync keep their own tokens. These open only the sync address, never the server's shells or settings.
export class SyncHost {
  constructor(db, records, access) {
    db.exec('CREATE TABLE IF NOT EXISTS sync_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, digest TEXT UNIQUE NOT NULL)');
    this.records = records;
    this.access = access;
    this.find = db.prepare('SELECT id, name FROM sync_devices WHERE digest=?');
    this.list = db.prepare('SELECT id, name FROM sync_devices ORDER BY name');
    this.save = db.prepare('INSERT INTO sync_devices VALUES (?,?,?)');
    this.remove = db.prepare('DELETE FROM sync_devices WHERE id=?');
  }
  devices() { return this.list.all().map(device => ({ ...device, sync: true })); }
  revoke(id) { return Number(this.remove.run(id).changes) > 0; }
  pair({ code, name }) {
    const checked = this.access.redeem(code, name);
    if (!checked) throw new InputError('That code is invalid or expired. Get a fresh code on the server.', 403);
    const id = randomBytes(8).toString('hex'), token = randomBytes(32).toString('base64url');
    this.save.run(id, checked, digest(token));
    return { id, token };
  }
  authorize(req) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1], device = token && this.find.get(digest(token));
    if (!device) throw new InputError('This device is no longer connected. Connect it again with a new code.', 401);
    return device;
  }
  push(device, { records }) {
    if (!Array.isArray(records) || records.length > pageSize || !records.every(validRecord)) throw new InputError('Unsupported sync records. Update dispatch on both sides.');
    const latest = Date.now() + maxAheadMs;
    if (records.some(record => record.at > latest)) throw new InputError('This device’s clock is ahead. Correct its time, then sync again.');
    const kept = records.filter(({ kind, id, at, body }) => this.records.put({ kind, id, at, body, device: device.id, deviceName: device.name }));
    return { kept: kept.length };
  }
  changes(since) {
    if (!Number.isSafeInteger(since) || since < 0) throw new InputError('Unsupported sync position.');
    const records = this.records.since(since, pageSize);
    return { records: records.map(({ unsent, ...record }) => record), next: records.at(-1)?.seq ?? since, more: records.length === pageSize };
  }
  // Browsers never call this address, so a request that names an origin is refused.
  async handle(req, url, readBody) {
    if (req.headers.host !== this.access.origin.host || req.headers.origin !== undefined) throw new InputError('Untrusted host or origin.', 403);
    const action = `${req.method} ${url.pathname.slice('/api/sync/'.length)}`;
    if (action === 'POST pair') return this.pair(await readBody(req));
    const device = this.authorize(req);
    if (action === 'GET changes') return this.changes(Number(url.searchParams.get('since') ?? 0));
    if (action === 'POST push') return this.push(device, await readBody(req, 8_000_000));
    if (action === 'POST erase') { await readBody(req); return { erased: this.records.eraseDevice(device.id) }; }
    if (action === 'POST leave') { await readBody(req); return { left: this.revoke(device.id) }; }
    throw new InputError('Not found', 404);
  }
}
