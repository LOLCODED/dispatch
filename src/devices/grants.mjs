import { createHash, randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';

// What a connected device may do on this one: read its chats, run chats here, manage it, and open each profile listed by its id.
// Each is given on its own.
export const permissions = ['read', 'run', 'manage'];
// What a device may ask for beforehand. Managing is never suggested to whoever approves.
export const wishedFor = value => Array.isArray(value) ? ['read', 'run'].filter(item => value.includes(item)) : [];
const profileShape = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const known = item => permissions.includes(item) || profileShape.test(item);
export const digest = value => createHash('sha256').update(value).digest('hex');

export function deviceName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 60 && !/\p{C}/u.test(name) ? name : null;
}

export function validPermissions(value) {
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string' || !known(item))) throw new InputError('Choose what this device may do.');
  return [...new Set(value)];
}

export function addColumns(db, table, columns) {
  const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name));
  for (const [name, type] of Object.entries(columns)) if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

const read = row => row && { ...row, access: row.access.split(',').filter(Boolean) };

export class Grants {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS sync_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, access TEXT NOT NULL, seen INTEGER);
      CREATE TABLE IF NOT EXISTS opened_profiles (device TEXT NOT NULL, profile TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (device, profile))`);
    this.openedOn = db.prepare('SELECT d.id, d.name, d.access, o.at FROM opened_profiles o JOIN sync_devices d ON d.id=o.device WHERE o.profile=? ORDER BY d.name');
    this.markOpened = db.prepare('REPLACE INTO opened_profiles VALUES (?,?,?)');
    this.dropOpened = db.prepare('DELETE FROM opened_profiles WHERE device=?');
    const columns = 'id, name, access, seen';
    this.byDigest = db.prepare(`SELECT ${columns} FROM sync_devices WHERE digest=?`);
    this.byId = db.prepare(`SELECT ${columns} FROM sync_devices WHERE id=?`);
    this.every = db.prepare(`SELECT ${columns} FROM sync_devices ORDER BY name`);
    this.insert = db.prepare('INSERT INTO sync_devices (id, name, digest, access) VALUES (?,?,?,?)');
    this.remove = db.prepare('DELETE FROM sync_devices WHERE id=?');
    this.update = db.prepare('UPDATE sync_devices SET name=?, access=? WHERE id=?');
    this.touch = db.prepare('UPDATE sync_devices SET seen=? WHERE id=?');
  }
  list() { return this.every.all().map(read); }
  get(id) { return read(this.byId.get(id)); }
  find(token) { return token ? read(this.byDigest.get(digest(token))) : undefined; }
  add({ name, tokenDigest, access }) {
    const id = randomBytes(8).toString('hex');
    this.insert.run(id, name, tokenDigest, access.join());
    return this.get(id);
  }
  change(id, { name, access }) {
    const device = this.get(id);
    if (device) this.update.run(name ?? device.name, (access ?? device.access).join(), id);
    return Boolean(device);
  }
  // The older one keeps its id, on which everything it sent here depends, and takes over the token and access of the newer.
  replace(older, newer) {
    const { digest: token, access } = this.db.prepare('SELECT digest, access FROM sync_devices WHERE id=?').get(newer);
    this.revoke(newer);
    this.db.prepare('UPDATE sync_devices SET digest=?, access=? WHERE id=?').run(token, access, older);
  }
  revoke(id) {
    this.dropOpened.run(id);
    return Number(this.remove.run(id).changes) > 0;
  }
  opened(profile) { return this.openedOn.all(profile).map(read).filter(({ access }) => access.includes(profile)).map(({ id, name, at }) => ({ id, name, seen: at })); }
}
