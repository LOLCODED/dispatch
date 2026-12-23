import { randomUUID } from 'node:crypto';

const valid = profile => typeof profile?.id === 'string' && /^[a-f0-9-]{36}$/.test(profile.id) && typeof profile.name === 'string' && profile.name.length <= 60;

// Which profile this data belongs to, the same on every device that has it open.
export class ProfileIdentity {
  constructor(db) {
    db.exec('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.one = db.prepare("SELECT value FROM sync_meta WHERE key='profile'");
    this.write = db.prepare("REPLACE INTO sync_meta VALUES ('profile', ?)");
    this.readKeeping = db.prepare("SELECT value FROM sync_meta WHERE key='keeping'");
    this.writeKeeping = db.prepare("REPLACE INTO sync_meta VALUES ('keeping', ?)");
  }
  get current() { const row = this.one.get(); return row ? JSON.parse(row.value) : null; }
  keep({ id, name }) { this.write.run(JSON.stringify({ id, name })); return { id, name }; }
  ensure(name = 'This profile') { return this.current ?? this.keep({ id: randomUUID(), name }); }
  // Whether this device holds the profile for others. It starts when the first of them opens it.
  get keeping() { return this.readKeeping.get()?.value === 'yes'; }
  set keeping(value) { this.writeKeeping.run(value ? 'yes' : 'no'); }
  adopt(profile) { return this.current ?? (valid(profile) ? this.keep(profile) : null); }
}
