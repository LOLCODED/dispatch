import { createHash } from 'node:crypto';
import { plainMessage } from './agent-message.mjs';
import { labels, terminal } from './catalog.mjs';
import { conversationKey } from './board-state.mjs';
import { runProcess } from './process.mjs';
import { redact } from './redact.mjs';
import { fullEnvironment } from './shell-environment.mjs';

const kept = { perWorkflow: 200, chats: 50, activity: 2000, windowMs: 60 * 86_400_000 }, commandMs = 60_000, shownOutput = 4000, sameTroubleMs = 86_400_000;
// What a check found: 0 nothing to tell, 1 it needs the owner, 2 news.
export const found = { nothing: 0, problem: 1, news: 2 };
const firstLine = text => plainMessage(text ?? '').split('\n').map(line => line.replace(/^[#*\-\s]+|\*\*/g, '').trim()).find(Boolean)?.slice(0, 300) ?? '';

// 91% and 92% full are the same trouble; another file or another error is not.
const troubleMark = (exitCode, output) => createHash('sha256').update(`${exitCode} ${output.replace(/\d+/g, '0')}`).digest('hex').slice(0, 16);

// What every check came to, for the owner to look back on. Old rows go, so a check every five minutes costs no more than a daily one.
export class WorkflowChecks {
  constructor(engine) {
    this.engine = engine; this.db = engine.store.db; this.checking = new Set();
    if (!this.db.prepare('PRAGMA table_info(workflow_checks)').all().some(column => column.name === 'told')) this.db.exec('ALTER TABLE workflow_checks ADD COLUMN told INTEGER; UPDATE workflow_checks SET told=1');
  }
  get trouble() { return this.engine.store.state.workflowTrouble ??= {}; }

  add(owner, { message, run = null, attention = 0 }) {
    const { lastInsertRowid } = this.db.prepare('INSERT INTO workflow_checks(owner,at,message,run,attention,told) VALUES(?,?,?,?,?,?)').run(owner, Date.now(), message, run, Number(attention), run ? null : 1);
    this.db.prepare('DELETE FROM workflow_checks WHERE owner=? AND id<=(SELECT id FROM workflow_checks WHERE owner=? ORDER BY id DESC LIMIT 1 OFFSET ?)').run(owner, owner, kept.perWorkflow);
    return Number(lastInsertRowid);
  }
  update(id, { message, run = null, attention = 0 }) { this.db.prepare('UPDATE workflow_checks SET message=?, run=?, attention=?, told=? WHERE id=?').run(message, run, Number(attention), run ? null : 1, id); }
  latest(owner) { return this.db.prepare('SELECT * FROM workflow_checks WHERE owner=? ORDER BY id DESC LIMIT 1').get(owner); }
  history(owner) { return this.db.prepare('SELECT * FROM workflow_checks WHERE owner=? ORDER BY id DESC LIMIT 100').all(owner); }
  tidy(now = Date.now()) {
    this.db.prepare('DELETE FROM activity WHERE id<=(SELECT id FROM activity ORDER BY id DESC LIMIT 1 OFFSET ?)').run(kept.activity);
    // Tickets, alerts and pull requests are claimed for good under a JSON key. Only the times that passed are let go.
    this.db.prepare("DELETE FROM claims WHERE at<? AND key NOT LIKE '[%'").run(now - kept.windowMs);
  }

  report(run, { news, line }) {
    run.workflowResult = { news, line };
    this.db.prepare('UPDATE workflow_checks SET message=?, attention=?, told=1 WHERE run=?').run([line, run.workflowNote].filter(Boolean).join(' · '), news ? found.news : found.nothing, run.id);
  }
  // An agent that ended without saying whether it matters is shown to the owner: silence would hide the answer.
  settle() {
    const rows = this.db.prepare('SELECT DISTINCT run FROM workflow_checks WHERE run IS NOT NULL AND told IS NULL').all();
    for (const { run: id } of rows) {
      const run = this.engine.runs.find(item => item.id === id);
      if (run && (!run.workflowKey || !terminal.has(run.status))) continue;
      if (run?.status === 'ready') this.report(run, { news: true, line: firstLine(run.summary) || 'Done' });
      else this.db.prepare('UPDATE workflow_checks SET message=coalesce(?, message), told=1 WHERE run=?').run(run ? [labels[run.status] ?? run.status, firstLine(run.question)].filter(Boolean).join(' · ') : null, id);
      if (run) this.#forgetOld(run.workflowKey);
    }
    return rows.length > 0;
  }

  // A chat the owner went on in, pinned or still has to answer is theirs. The others go once there are many newer ones.
  #forgetOld(key) {
    const { board } = this.engine.store.state, old = this.engine.runs.filter(run => run.workflowKey === key).slice(kept.chats);
    for (const run of old.filter(item => item.status === 'ready' && !item.supersededBy && !board?.items?.[conversationKey(item)]?.pinned)) {
      this.db.prepare('UPDATE workflow_checks SET run=NULL WHERE run=?').run(run.id);
      this.forget?.(run.id).catch(error => console.error('Old workflow chat:', error.message));
    }
  }

  // A command costs nothing, so it decides whether an agent is needed at all.
  async first(policy, owner) {
    const { exitCode, output, timedOut } = await runProcess('/bin/sh', ['-c', policy.command], { timeoutMs: commandMs, env: fullEnvironment() });
    if (exitCode === 0) { delete this.trouble[owner]; this.engine.store.saveSoon(); return { quiet: 'Nothing to do' }; }
    const before = this.trouble[owner], mark = troubleMark(exitCode, output);
    if (policy.every && before?.mark === mark && Date.now() - before.at < sameTroubleMs) return { quiet: 'Still the same, already reported' };
    return { mark, output: `${timedOut ? 'It took longer than a minute.' : `Exit code ${exitCode}.`}\n${redact(output.trim()).slice(-shownOutput)}` };
  }
  reported(owner, mark) { this.trouble[owner] = { at: Date.now(), mark }; this.engine.store.saveSoon(); }
}
