import { createHmac, timingSafeEqual } from 'node:crypto';
import { InputError } from './engine.mjs';

// A webhook can only bring a scheduled read forward. Never forward event
// comments, instructions, links or environment to a process or a model.
export function verifyEvent(bytes, signature, secret) {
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

export class ReviewEvents {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, expires INTEGER);
      CREATE TABLE IF NOT EXISTS pending (run TEXT PRIMARY KEY, sha TEXT, due INTEGER, count INTEGER);`);
  }
  receive(id, targets, runs, now = Date.now()) {
    if (!/^[a-z0-9-]{1,100}$/i.test(id ?? '')) throw new InputError('Invalid delivery identifier.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM deliveries WHERE expires < ?').run(now);
      const fresh = this.db.prepare('INSERT OR IGNORE INTO deliveries VALUES(?,?)').run(id, now + 7 * 86400000).changes;
      let queued = 0;
      if (fresh)
        for (const run of runs) {
          const { headSha, pr } = run.delivery;
          if (!targets.some((t) => t.url === pr.url && (!t.sha || t.sha === headSha))) continue;
          this.db
            .prepare('INSERT INTO pending VALUES (?,?,?,1) ON CONFLICT(run) DO UPDATE SET count=count+1')
            .run(run.id, headSha, now + 30000);
          queued++;
        }
      this.db.exec('COMMIT');
      return { duplicate: !fresh, queued };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  due(now) {
    return this.db.prepare('SELECT * FROM pending WHERE due<=?').all(now);
  }
  complete(event) {
    this.db.prepare('DELETE FROM pending WHERE run=? AND count=?').run(event.run, event.count);
  }
}
