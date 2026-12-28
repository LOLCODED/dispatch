const kinds = new Set(['turn', 'chat', 'widget', 'home', 'project', 'workflow', 'repository', 'copy', 'plugin', 'plugin-copy']), maxBody = 120_000;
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

export const recordMark = ({ kind, id, at }) => `${kind}:${id}:${at}`;
const read = row => row && { ...row, body: JSON.parse(row.body), unsent: Boolean(row.unsent) };

export function savedRecords(db) {
  const kept = db.prepare("SELECT 1 FROM sqlite_master WHERE name='sync_records'").get();
  return kept ? db.prepare('SELECT * FROM sync_records ORDER BY seq').all().map(read) : [];
}

export class RecordStore {
  revision = 0;
  constructor(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS sync_records (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, device TEXT NOT NULL, deviceName TEXT NOT NULL,
      at INTEGER NOT NULL, body TEXT NOT NULL, unsent INTEGER NOT NULL, UNIQUE (kind, id))`);
    this.db = db;
    this.one = db.prepare('SELECT * FROM sync_records WHERE kind=? AND id=?');
    this.every = db.prepare('SELECT * FROM sync_records ORDER BY seq');
    this.kind = db.prepare('SELECT * FROM sync_records WHERE kind=? ORDER BY seq');
    this.after = db.prepare(`SELECT * FROM sync_records WHERE seq>? ORDER BY seq LIMIT ?`);
    this.waiting = db.prepare(`SELECT * FROM sync_records WHERE unsent=1 ORDER BY seq LIMIT ?`);
    this.count = db.prepare('SELECT COUNT(*) AS total FROM sync_records WHERE unsent=1');
    this.write = db.prepare('REPLACE INTO sync_records (kind, id, device, deviceName, at, body, unsent) VALUES (?,?,?,?,?,?,?)');
    this.first = db.prepare('SELECT 1 FROM sync_records LIMIT 1');
    this.sent = db.prepare('UPDATE sync_records SET unsent=0 WHERE seq=?');
  }
  get(kind, id) { return read(this.one.get(kind, id)); }
  all() { return this.every.all().map(read); }
  of(kind) { return this.kind.all(kind).map(read); }
  since(seq, limit) { return this.after.all(seq, limit).map(read); }
  unsent(limit) { return this.waiting.all(limit).map(read); }
  get pending() { return this.count.get().total; }
  // Replacing a record gives it a new sequence number, which is how other devices learn of the change.
  put(record, { unsent = false } = {}) {
    if (!accepts(this.get(record.kind, record.id), record)) return false;
    this.write.run(record.kind, record.id, record.device, record.deviceName, record.at, JSON.stringify(record.body), unsent ? 1 : 0);
    this.revision++;
    return true;
  }
  markSent(records) { for (const { seq } of records) this.sent.run(seq); }
  // Written while this computer's clock was wrong. No other device would take a time that has not come yet.
  correctFuture(now, allowed) { if (this.db.prepare('UPDATE sync_records SET at=? WHERE unsent=1 AND at>?').run(now, now + allowed).changes) this.revision++; }
  resend(device) { this.db.prepare('UPDATE sync_records SET unsent=1 WHERE device=?').run(device); }
  // Whether another device read these records before they were replaced by an older copy: they end too early, or hold something else in that place.
  rewound(seq, seen) {
    const { top } = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS top FROM sync_records').get(), there = this.db.prepare('SELECT * FROM sync_records WHERE seq=?').get(seq);
    return top < seq || Boolean(seen && there) && recordMark(there) !== seen;
  }
  last() { const row = this.db.prepare('SELECT * FROM sync_records ORDER BY seq DESC LIMIT 1').get(); return row && { seq: row.seq, mark: recordMark(row) }; }
  eraseDevice(device) {
    const { changes } = this.db.prepare('DELETE FROM sync_records WHERE device=?').run(device);
    this.revision++;
    return Number(changes);
  }
  get any() { return Boolean(this.first.get()); }
  // A device gets another id where the profile is kept, or the profile moves. After a move, a workflow that ran on a place
  // which does not come along waits, paused, with the device that moved it.
  rehome(devices, { own, resend = false, moved = false }) {
    for (const record of this.all()) {
      const device = devices.get(record.device) ?? record.device, workflow = record.kind === 'workflow' && !record.body.deleted, body = workflow ? this.replaced(record.body, devices, moved && own) : record.body, changed = body !== record.body;
      this.write.run(record.kind, record.id, changed ? own : device, record.deviceName, changed ? Math.max(Date.now(), record.at + 1) : record.at, JSON.stringify(body), resend ? 1 : 0);
    }
    this.revision++;
  }
  replaced(body, devices, owner) {
    const runsOn = devices.get(body.runsOn) ?? body.runsOn;
    if (owner && runsOn !== owner) return { ...body, runsOn: owner, policy: { ...body.policy, paused: true } };
    return runsOn === body.runsOn ? body : { ...body, runsOn };
  }
}
