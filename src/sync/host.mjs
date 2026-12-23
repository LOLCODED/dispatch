import { deviceName, digest, Grants, permissions, validPermissions } from '../devices/grants.mjs';
import { InputError } from '../engine.mjs';
import { legacyKinds, validRecord } from './records.mjs';

const pageSize = 200, maxAheadMs = 300_000, onlineMs = 30_000;
export const hostId = 'server', syncVersion = 2;
const needs = { push: 'profile', changes: 'profile', erase: 'profile', slot: 'profile', offer: 'profile', run: 'run', runs: 'run', command: 'run', devices: 'manage' };
const bearer = req => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];

// Computers connected to this server keep their own tokens. None opens the server's shells or settings; each action
// needs the one permission it is listed under, given by an owner.
export class SyncHost {
  constructor({ db, records, access, identity, runs, details, name }) {
    Object.assign(this, { records, access, identity, runs, details, name, grants: new Grants(db) });
    db.exec('CREATE TABLE IF NOT EXISTS run_slots (key TEXT PRIMARY KEY, device TEXT NOT NULL, at INTEGER NOT NULL)');
    this.takeSlot = db.prepare('INSERT OR IGNORE INTO run_slots VALUES (?,?,?)');
    this.slotOwner = db.prepare('SELECT device FROM run_slots WHERE key=?');
    this.dropSlots = db.prepare('DELETE FROM run_slots WHERE at<?');
  }

  listed() { return this.grants.list().map(device => ({ ...device, online: this.online(device), kind: 'computer' })); }
  online({ seen }) { return Boolean(seen && Date.now() - seen < onlineMs); }
  revoke(id) {
    const removed = this.grants.revoke(id);
    if (removed) this.runs.forgetDevice(id);
    return removed;
  }

  pair({ code, name }) {
    const found = this.access.codes.redeem(code, name, access => access !== 'full');
    if (!found) throw new InputError('That code is invalid or expired. Get a fresh code on the server.', 403);
    const token = this.access.newToken(), access = found.access === 'any' ? ['profile'] : found.access;
    return { id: this.grants.add({ name: found.name, tokenDigest: digest(token), access }).id, token, access };
  }

  ask({ name, tokenDigest, wants }) {
    const { number, expires } = this.access.requests.ask({ name, tokenDigest, kind: 'computer', wants: validPermissions(wants) });
    return { number, expires };
  }
  admit({ name, tokenDigest, device }, access) {
    if (!device) return this.grants.add({ name, tokenDigest, access });
    const { access: held } = this.grants.get(device);
    return this.grants.change(device, { access: permissions.filter(item => held.includes(item) || access.includes(item)) });
  }

  // Says only what the asker already knows until an owner approves.
  asked(req) {
    const token = bearer(req), device = this.grants.find(token);
    if (device) return { state: 'approved', id: device.id, name: device.name, access: device.access, asking: Boolean(this.access.requests.ofDevice(device.id)) };
    return { state: (token && this.access.requests.find(digest(token))?.state) ?? 'expired' };
  }
  // A connected computer can ask for another permission. It gains nothing until an owner says yes.
  more(device, { wants }) {
    const { number, expires } = this.access.requests.ask({ name: device.name, tokenDigest: digest(this.access.newToken()), kind: 'computer', device: device.id, wants: validPermissions(wants) });
    return { number, expires };
  }

  authorize(req) {
    const device = this.grants.find(bearer(req));
    if (!device) throw new InputError('This computer is no longer connected. Connect it again.', 401);
    return device;
  }

  push(device, { records }) {
    if (!Array.isArray(records) || records.length > pageSize || !records.every(validRecord)) throw new InputError('Unsupported sync records. Update dispatch on both sides.');
    const latest = Date.now() + maxAheadMs;
    if (records.some(record => record.at > latest)) throw new InputError('This device’s clock is ahead. Correct its time, then sync again.');
    const kept = records.filter(record => this.mayWrite(device, record)).filter(({ kind, id, at, body }) => this.records.put({ kind, id, at, body, device: device.id, deviceName: device.name }));
    return { kept: kept.length };
  }
  // A schedule that runs on the server is work on the server, so it needs that permission too.
  mayWrite(device, { kind, id, body }) {
    if (kind !== 'workflow' || device.access.includes('run')) return true;
    return body.runsOn !== hostId && this.records.get(kind, id)?.body.runsOn !== hostId;
  }

  changes({ since, version }) {
    if (!Number.isSafeInteger(since) || since < 0) throw new InputError('Unsupported sync position.');
    const records = this.records.since(since, pageSize, version >= 2 ? null : legacyKinds);
    return { records: records.map(({ unsent, ...record }) => record), next: records.at(-1)?.seq ?? since, more: records.length === pageSize };
  }

  // One profile is stored per server. The first one to arrive is it; another is noticed before anything is mixed.
  offer(device, profile) {
    if (!this.identity.current && this.records.any && !this.records.wroteAny(device.id)) this.identity.ensure('The profile already here');
    const stored = this.identity.adopt(profile);
    return { stored, same: !stored || stored.id === profile?.id };
  }

  async hello(device) {
    this.grants.touch.run(Date.now(), device.id);
    const has = item => device.access.includes(item), asked = this.access.requests.ofDevice(device.id);
    return {
      version: syncVersion, me: { id: device.id, name: device.name, access: device.access }, asking: asked && { number: asked.number, wants: asked.wants },
      server: { name: this.name(), ...(has('run') && { runs: this.runs.limit, ...await this.details.read() }) },
      ...(has('profile') && { stored: this.identity.current, openOn: this.grants.list().filter(item => item.access.includes('profile')).map(item => ({ id: item.id, name: item.name, online: this.online(item), seen: item.seen })) }),
      ...(has('manage') && { asks: this.access.requests.list() }),
    };
  }

  // The first one to ask for a scheduled time gets it, wherever the workflow is moving from or to.
  slot(device, { key }) {
    if (typeof key !== 'string' || !key || key.length > 200) throw new InputError('Unsupported schedule.');
    this.dropSlots.run(Date.now() - 40 * 86_400_000);
    this.takeSlot.run(key, device.id, Date.now());
    return { yours: this.slotOwner.get(key).device === device.id };
  }

  rename(device, { name }) {
    const label = deviceName(name);
    if (!label) throw new InputError('Name this computer, up to 60 characters.');
    this.grants.change(device.id, { name: label });
    return { name: label };
  }
  // Gives up some permissions. A computer with none left is no longer connected.
  leave(device, { access = permissions }) {
    const kept = device.access.filter(item => !validPermissions(access).includes(item));
    if (!kept.length) return { left: this.revoke(device.id) };
    this.grants.change(device.id, { access: kept });
    return { left: true };
  }

  perform(device, action, data) {
    if (needs[action] && !device.access.includes(needs[action])) throw new InputError('An owner of this server has not allowed that for this computer.', 403);
    const actions = {
      hello: () => this.hello(device), more: () => this.more(device, data), rename: () => this.rename(device, data), leave: () => this.leave(device, data),
      push: () => this.push(device, data), changes: () => this.changes(data), erase: () => ({ erased: this.records.eraseDevice(device.id) }), slot: () => this.slot(device, data), offer: () => this.offer(device, data),
      run: () => this.runs.accept(device, data), runs: () => this.runs.list(device, data).then(chats => ({ chats })), command: () => this.runs.command(device, data),
      devices: () => this.access.control(data),
    };
    if (!Object.hasOwn(actions, action)) throw new InputError('Not found', 404);
    return actions[action]();
  }

  // Browsers never call this address, so a request that names an origin is refused.
  async handle(req, url, readBody) {
    if (req.headers.host !== this.access.origin.host || req.headers.origin !== undefined) throw new InputError('Untrusted host or origin.', 403);
    const action = url.pathname.slice('/api/sync/'.length), get = req.method === 'GET';
    if (!get && action === 'pair') return this.pair(await readBody(req));
    if (!get && action === 'ask') return this.ask(await readBody(req, 2048));
    if (get && action === 'asked') return this.asked(req);
    const device = this.authorize(req);
    if (!['GET', 'POST'].includes(req.method) || get !== (action === 'changes')) throw new InputError('Not found', 404);
    const { searchParams } = url, position = () => ({ since: Number(searchParams.get('since') ?? 0), version: Number(searchParams.get('version') ?? 1) });
    return this.perform(device, action, get ? position() : await readBody(req, 8_000_000));
  }
}
