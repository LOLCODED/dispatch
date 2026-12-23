import { createHash, randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';

// What a connected computer may do on a server. profile: open the profile stored there. run: run chats there.
// manage: add and remove devices. Each is given on its own, and none of them opens a terminal or settings.
export const permissions = ['profile', 'run', 'manage'];
export const digest = value => createHash('sha256').update(value).digest('hex');

export function deviceName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 60 && !/\p{C}/u.test(name) ? name : null;
}

export function validPermissions(value) {
  if (!Array.isArray(value) || !value.length || value.some(item => !permissions.includes(item))) throw new InputError('Choose what this computer may do.');
  return permissions.filter(item => value.includes(item));
}

export function addColumns(db, table, columns) {
  const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name));
  for (const [name, type] of Object.entries(columns)) if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

const read = row => row && { ...row, access: row.access.split(',').filter(Boolean) };

// Computers paired before permissions existed keep exactly what they had: the stored profile.
export class Grants {
  constructor(db) {
    db.exec('CREATE TABLE IF NOT EXISTS sync_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, digest TEXT UNIQUE NOT NULL)');
    addColumns(db, 'sync_devices', { access: "TEXT NOT NULL DEFAULT 'profile'", seen: 'INTEGER' });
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
  revoke(id) { return Number(this.remove.run(id).changes) > 0; }
}
