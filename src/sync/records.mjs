// Devices from before version 2 refuse a page with any other kind, so they are never sent one.
export const legacyKinds = ['turn', 'chat'];
const kinds = new Set([...legacyKinds, 'widget', 'home', 'workflow']), maxBody = 120_000;
const idShape = /^[a-f0-9-]{1,64}$/;

export function validRecord(record) {
  const { kind, id, at, body } = record ?? {};
  return kinds.has(kind) && idShape.test(id ?? '') && Number.isSafeInteger(at) && at > 0 && body && typeof body === 'object' && !Array.isArray(body) &&
    (kind !== 'turn' || idShape.test(body.chat ?? '')) && JSON.stringify(body).length <= maxBody;
}

// A turn belongs to the device that ran it. A chat's title, project and pin go to the latest change, wherever it was made.
export function accepts(existing, incoming) {
  if (!existing) return true;
  if (incoming.kind === 'turn' && existing.device !== incoming.device) return false;
  return incoming.at > existing.at || (incoming.at === existing.at && incoming.device > existing.device);
}

const read = row => row && { ...row, body: JSON.parse(row.body), unsent: Boolean(row.unsent) };

export class RecordStore {
  revision = 0;
  constructor(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS sync_records (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, device TEXT NOT NULL, deviceName TEXT NOT NULL,
      at INTEGER NOT NULL, body TEXT NOT NULL, unsent INTEGER NOT NULL, UNIQUE (kind, id))`);
    this.db = db;
    this.one = db.prepare('SELECT * FROM sync_records WHERE kind=? AND id=?');
    this.every = db.prepare('SELECT * FROM sync_records ORDER BY seq');
    const known = "(? IS NULL OR kind IN ('turn','chat'))";
    this.after = db.prepare(`SELECT * FROM sync_records WHERE seq>? AND ${known} ORDER BY seq LIMIT ?`);
    this.waiting = db.prepare(`SELECT * FROM sync_records WHERE unsent=1 AND ${known} ORDER BY seq LIMIT ?`);
    this.count = db.prepare('SELECT COUNT(*) AS total FROM sync_records WHERE unsent=1');
    this.write = db.prepare('REPLACE INTO sync_records (kind, id, device, deviceName, at, body, unsent) VALUES (?,?,?,?,?,?,?)');
    this.first = db.prepare('SELECT 1 FROM sync_records LIMIT 1');
    this.dropOne = db.prepare('DELETE FROM sync_records WHERE seq=?');
    this.sent = db.prepare('UPDATE sync_records SET unsent=0 WHERE seq=?');
  }
  get(kind, id) { return read(this.one.get(kind, id)); }
  all() { return this.every.all().map(read); }
  of(kind) { return this.all().filter(record => record.kind === kind); }
  since(seq, limit, only = null) { return this.after.all(seq, only && 1, limit).map(read); }
  unsent(limit, only = null) { return this.waiting.all(only && 1, limit).map(read); }
  get pending() { return this.count.get().total; }
  // Replacing a record gives it a new sequence number, which is how other devices learn of the change.
  put(record, { unsent = false } = {}) {
    if (!accepts(this.get(record.kind, record.id), record)) return false;
    this.write.run(record.kind, record.id, record.device, record.deviceName, record.at, JSON.stringify(record.body), unsent ? 1 : 0);
    this.revision++;
    return true;
  }
  markSent(records) { for (const { seq } of records) this.sent.run(seq); }
  eraseDevice(device) {
    const { changes } = this.db.prepare('DELETE FROM sync_records WHERE device=?').run(device);
    this.revision++;
    return Number(changes);
  }
  wroteAny(device) { return Boolean(this.db.prepare('SELECT 1 FROM sync_records WHERE device=? LIMIT 1').get(device)); }
  get any() { return Boolean(this.first.get()); }
  // Before a profile moves to a server: this computer's own turns are gathered afresh, and what other servers ran goes along.
  resend(ownIds) {
    const own = new Set(ownIds);
    for (const record of this.of('turn')) if (own.has(record.id)) this.dropOne.run(record.seq);
    this.db.exec('UPDATE sync_records SET unsent=1');
    this.revision++;
  }
  keepTurns(ids) {
    const kept = new Set(ids);
    for (const record of this.all()) if (record.kind !== 'turn' || !kept.has(record.id)) this.dropOne.run(record.seq);
    this.revision++;
  }
}
