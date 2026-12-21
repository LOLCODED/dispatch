import { createHmac, timingSafeEqual } from 'node:crypto';
import { InputError } from './engine.mjs';

// A webhook can only bring a scheduled read forward. Never forward event
// comments, instructions, links or environment to a process or a model.
function signedBody(bytes, signature, secret) {
  if (
    !secret ||
    !/^sha256=[a-f0-9]{64}$/.test(signature ?? '') ||
    !timingSafeEqual(createHmac('sha256', secret).update(bytes).digest(), Buffer.from(signature.slice(7), 'hex'))
  ) {
    throw new InputError('Invalid event signature.', 403);
  }
  let event;
  try {
    event = JSON.parse(bytes);
  } catch {
    throw new InputError('Invalid event.');
  }
  return event;
}

export function verifyTicketEvent(bytes, signature, secret) {
  const event = signedBody(bytes, signature, secret);
  if (typeof event?.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(event.id) ||
      typeof event.workspaceId !== 'string' || !/^(?:all|[a-f0-9-]{1,64})$/.test(event.workspaceId))
    throw new InputError('Invalid ticket notification.');
  return { id: event.id, workspaceId: event.workspaceId };
}

export function verifyEvent(bytes, signature, secret) {
  const event = signedBody(bytes, signature, secret);
  const repo = event?.repository?.full_name;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) return [];
  const check = event.check_run ?? event.check_suite;
  const targets = check?.pull_requests ?? [event.pull_request ?? (event.issue?.pull_request && event.issue)];
  if (!Array.isArray(targets)) return [];
  return targets
    .filter((p) => Number.isSafeInteger(p?.number) && p.number > 0)
    .map((p) => ({
      url: 'https://github.com/' + repo + '/pull/' + p.number,
      sha: check?.head_sha ?? p.head?.sha,
    }));
}

export const ticketBinding = policy => JSON.stringify([policy.mode, policy.connector, policy.connectionId, policy.trigger]);

export class ReviewEvents {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, expires INTEGER);
      CREATE TABLE IF NOT EXISTS pending (run TEXT PRIMARY KEY, sha TEXT, due INTEGER, count INTEGER);`);
  }
  receive(id, targets, runs, now = Date.now()) {
    const matches = runs.filter(({ delivery }) => targets.some(t =>
      t.url === delivery.pr.url && (!t.sha || t.sha === delivery.headSha)));
    return this.enqueue(id, matches.map(r => [r.watchKey ?? r.id, r.delivery.headSha]), now);
  }
  ticket({ id, workspaceId }, policy, now = Date.now()) {
    const keys = policy ? [['tickets:' + workspaceId, ticketBinding(policy)]] : [];
    return this.enqueue(id, keys, now, 'ticket:');
  }
  enqueue(id, keys, now, prefix = '') {
    if (!/^[a-z0-9-]{1,100}$/i.test(id ?? '')) throw new InputError('Invalid delivery identifier.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM deliveries WHERE expires < ?').run(now);
      const fresh = this.db.prepare('INSERT OR IGNORE INTO deliveries VALUES(?,?)').run(prefix + id, now + 7 * 86400000).changes;
      let queued = 0;
      if (fresh)
        for (const [key, revision] of keys) {
          this.db
            .prepare('INSERT INTO pending VALUES (?,?,?,1) ON CONFLICT(run) DO UPDATE SET count=count+1, sha=excluded.sha')
            .run(key, revision, now + 2000);
          queued++;
        }
      this.db.exec('COMMIT');
      return { duplicate: !fresh, queued };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  next() {
    return this.db.prepare('SELECT min(due) AS due FROM pending').get().due;
  }
  due(now) {
    return this.db.prepare('SELECT * FROM pending WHERE due<=?').all(now);
  }
  complete(event) {
    this.db.prepare('DELETE FROM pending WHERE run=? AND count=? AND sha=?').run(event.run, event.count, event.sha);
  }
}
