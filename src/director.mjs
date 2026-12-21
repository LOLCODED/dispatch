import { clockTime } from './schedule-import.mjs';
import { ReviewEvents } from './review-events.mjs';
import { InputError } from './engine.mjs';
import { pullRequestState, activeStatuses } from './board-state.mjs';

const schedules = { tickets: ['09:00', '12:30', '16:00'], alerts: ['08:30'], reviews: [] };
const pad = (n) => String(n).padStart(2, '0');
export function slot(source, date, times) {
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes());
  if (source === 'reviews') return day + ' ' + pad(date.getHours()) + ':' + pad(5 * Math.floor(date.getMinutes() / 5));
  if ([0, 6].includes(date.getDay())) return null;
  const latest = (times ?? schedules[source]).findLast((start) => time >= start);
  return latest ? day + ' ' + latest : null;
}
export function catchupSlot(catchup, date) {
  const weekday = ![0, 6].includes(date.getDay());
  const times = [...catchup.daily, ...(weekday ? catchup.weekdays : [])].sort();
  const clock = pad(date.getHours()) + ':' + pad(date.getMinutes());
  const latest = times.findLast((time) => time <= clock);
  return latest ? [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') + ' ' + latest : null;
}
export function policies(live, values) {
  if (!Array.isArray(values) || values.length > 100) throw new InputError('Supply up to 100 workflows.');
  const keys = new Set();
  return values.map((entry) => {
    const { projectId, source, mode, connector } = entry ?? {};
    const key = projectId + ':' + source;
    if (
      keys.has(key) ||
      !live.projects.some((p) => p.id === projectId) ||
      !Object.hasOwn(schedules, source) ||
      !['observe', 'active'].includes(mode)
    )
      throw new InputError('Choose one workflow per project and source.');
    if (
      source !== 'reviews' &&
      (!live.registry.hook(connector, 'workflow.scan') || live.registry.hook(connector, 'workflow.scan').access === 'write')
    )
      throw new InputError('Choose an installed queue connector.');
    const times = entry.times;
    if (
      times !== undefined &&
      (source === 'reviews' || !Array.isArray(times) || !times.length || times.length > 12 || !times.every(clockTime))
    )
      throw new InputError('Choose up to 12 local weekday times.');
    const catchup = entry.catchup;
    if (
      catchup !== undefined &&
      (source !== 'reviews' ||
        !catchup ||
        ![catchup.daily, catchup.weekdays].every((times) => Array.isArray(times) && times.length <= 12 && times.every(clockTime)))
    )
      throw new InputError('Invalid review catch-up schedule.');
    keys.add(key);
    return {
      projectId,
      source,
      mode,
      ...(catchup && { catchup: { daily: [...catchup.daily], weekdays: [...catchup.weekdays] } }),
      ...(times && { times: [...new Set(times)].sort() }),
      ...(source !== 'reviews' && { connector }),
    };
  });
}

export class Director {
  constructor(engine) {
    this.engine = engine;
    this.live = engine.live;
    this.db = engine.store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS claims (key TEXT PRIMARY KEY, at INTEGER, run TEXT);
      CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER, project TEXT, source TEXT, message TEXT, run TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS history USING fts5(id UNINDEXED, title, body);
    `);
    this.events = new ReviewEvents(this.db);
    this.db.exec('DELETE FROM history');
    this.index = new Map();
  }
  get workflows() {
    return this.engine.store.state.directorPaused ? [] : (this.engine.store.state.workflows ?? []);
  }
  log(policy, message, run = null) {
    this.db
      .prepare('INSERT INTO activity(at,project,source,message,run) VALUES(?,?,?,?,?)')
      .run(Date.now(), policy.projectId, policy.source, message, run);
  }
  recent() {
    return this.db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 30').all();
  }
  search(text) {
    const terms = text.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
    if (!terms) return [];
    const ids = new Set();
    for (const run of this.engine.runs) {
      ids.add(run.id);
      const body = [
        run.title,
        run.input,
        run.summary,
        run.branch,
        run.ticketId,
        run.delivery?.pr?.url,
        run.project?.name,
        run.status,
      ].join(' ');
      if (this.index.get(run.id) === body) continue;
      this.db.prepare('DELETE FROM history WHERE id=?').run(run.id);
      this.db.prepare('INSERT INTO history VALUES(?,?,?)').run(run.id, run.title ?? '', body);
      this.index.set(run.id, body);
    }
    for (const id of this.index.keys())
      if (!ids.has(id)) {
        this.db.prepare('DELETE FROM history WHERE id=?').run(id);
        this.index.delete(id);
      }
    return this.db
      .prepare('SELECT id,title FROM history WHERE history MATCH ? ORDER BY rank LIMIT 30')
      .all(terms.map((term) => '"' + term + '"*').join(' AND '))
      .filter((row) => ids.has(row.id));
  }
  claim(key) {
    return Boolean(this.db.prepare('INSERT OR IGNORE INTO claims(key,at) VALUES(?,?)').run(key, Date.now()).changes);
  }
  async tick(now = new Date(), manual = false) {
    if (this.engine.store.state.directorPaused || this.busy || this.engine.stopping) return;
    this.busy = true;
    try {
      const pending = this.events.due(now.getTime());
      for (const policy of this.workflows) {
        if (!this.workflows.includes(policy) || this.engine.stopping) break;
        const { projectId, source, mode } = policy,
          window = slot(source, now, policy.times);
        const project = this.live.projects.find((p) => p.id === projectId);
        if (!project) continue;
        const scheduled = manual || (window && this.claim([projectId, source, mode, window].join(':')));
        if (!scheduled && !(source === 'reviews' && pending.length)) continue;
        try {
          if (source === 'reviews') {
            await this.review(policy, scheduled ? null : pending);
            if (policy.catchup && this.workflows.includes(policy) && !this.engine.stopping) {
              const due = catchupSlot(policy.catchup, now);
              if (manual || (due && this.claim([projectId, 'inbox', due].join(':')))) await this.inbox(policy, project);
            }
          } else await this.scan(policy, project, now);
        } catch (error) {
          this.log(policy, 'Needs attention · ' + String(error.message).slice(0, 300));
        }
      }
      for (const event of pending) this.events.complete(event);
    } finally {
      this.busy = false;
    }
  }
  async inbox(policy, project) {
    const service = this.live.connectors;
    const connector = service.deliveryConnector(project);
    if (
      !connector ||
      !service.active(project, connector.id) ||
      this.live.registry.hook(connector.id, 'workflow.inbox')?.access !== 'read' ||
      !service.allows(project, connector.id, 'workflow.inbox')
    )
      throw new Error('Enable pull request reads for catch-up.');
    const items = await service.invoke(
      project,
      connector.id,
      'workflow.inbox',
      [{ workspace: project.repositoryPath, baseBranch: project.baseBranch }],
      { signal: AbortSignal.timeout(55000) },
    );
    if (!this.workflows.includes(policy) || this.engine.stopping) return;
    for (const item of items.slice(0, 30)) {
      if (this.engine.runs.some((r) => r.delivery?.pr?.url === item.url)) continue;
      if (!this.claim(JSON.stringify(['inbox', project.id, item.url, item.head, item.updated, item.state]))) continue;
      this.log(policy, item.state + ' · ' + item.url);
    }
  }
  async scan(policy, project, now) {
    const { projectId, source, mode, connector } = policy;
    const service = this.live.connectors;
    if (!service.active(project, connector)) throw new Error('Enable the queue connector for this repository.');
    const start = new Date(now);
    start.setDate(start.getDate() - (now.getDay() === 1 ? 3 : 1));
    const [hour, minute] = (policy.times?.[0] ?? '08:30').split(':').map(Number);
    start.setHours(hour, minute, 0, 0);
    const items = await service.invoke(project, connector, 'workflow.scan', [{ source, since: start.toISOString() }], {
      signal: AbortSignal.timeout(55000),
    });
    for (const item of items.slice(0, 9)) {
      if (!item.key || !item.input || typeof item.input !== 'string') throw new Error('Source returned an invalid item.');
      const key = JSON.stringify([connector, source, item.key]);
      if (this.db.prepare('SELECT 1 FROM claims WHERE key=?').get(key)) continue;
      if (source === 'tickets' && !service.identify(item.input, project).ref)
        throw new Error('Enable the matching ticket connector for this project.');
      if (this.engine.runs.some((run) => run.input === item.input || run.ticket?.sourceUrl === item.input)) continue;
      if (mode === 'observe') {
        this.log(policy, 'Would pick up · ' + item.input.slice(0, 165));
        return;
      }
      if (!this.workflows.includes(policy) || this.engine.stopping) return;
      if (this.engine.runs.some((run) => run.projectId === projectId && activeStatuses.has(run.status))) {
        this.log(policy, 'Waiting for current owner');
        return;
      }
      if (!this.claim(key)) continue;
      let run;
      try {
        run = await this.live.create(
          {
            projectId,
            input: item.input,
            kind: source === 'alerts' ? 'answer' : 'change',
            execution: 'auto',
          },
          { workflow: policy },
        );
      } catch (error) {
        // Intake failed before enqueue. A new scan may retry this item.
        this.db.prepare('DELETE FROM claims WHERE key=? AND run IS NULL').run(key);
        throw error;
      }
      this.engine.store.save();
      this.db.prepare('UPDATE claims SET run=? WHERE key=?').run(run.id, key);
      this.log(policy, 'Started · ' + run.title, run.id);
      return;
    }
    this.log(policy, 'No eligible work');
  }
  async merge(policy, run) {
    const { pr, headSha, ci } = run.delivery;
    if (
      policy.mode !== 'active' ||
      !this.workflows.includes(policy) ||
      this.engine.stopping ||
      !run.headSha ||
      headSha !== run.headSha ||
      ci?.sha !== headSha ||
      ci.state !== 'success' ||
      pr.reviewDecision !== 'APPROVED' ||
      pr.mergeable !== 'MERGEABLE' ||
      pr.baseRefName !== run.baseBranch ||
      run.linked?.length ||
      !run.revision ||
      !run.checks?.some((c) => c.status === 'passed' && c.revision === run.revision) ||
      run.checks.some((c) => c.revision === run.revision && c.status !== 'passed')
    )
      return;
    const project = this.live.projects.find((p) => p.id === run.projectId);
    const hook = this.live.registry
      .withHook('workflow.merge')
      .find(
        ({ connector, action }) =>
          project?.connectors?.[connector.id]?.enabled && project.connectors[connector.id].actions?.[action] === true,
      );
    if (!hook) return;
    const key = JSON.stringify(['merge', pr.url, headSha]);
    if (!this.claim(key)) return;
    const sent = await this.live.connectors.invoke(
      project,
      hook.connector.id,
      'workflow.merge',
      [
        {
          url: pr.url,
          head: headSha,
          branch: run.branch,
          base: run.baseBranch,
          workspace: run.workspace,
        },
      ],
      { signal: AbortSignal.timeout(55000) },
    );
    if (!sent) {
      this.db.prepare('DELETE FROM claims WHERE key=?').run(key);
      return;
    }
    this.log(policy, 'Merge requested · ' + pr.url, run.id);
    await this.live.refreshDelivery(run.id);
  }
  async review(policy, pending) {
    for (const run of this.live.pullRequests.watched().filter((run) => run.projectId === policy.projectId)) {
      if (!this.workflows.includes(policy) || this.engine.stopping) return;
      if (pending && !pending.some((e) => e.run === run.id && e.sha === run.delivery.headSha)) continue;
      try {
        const connector = this.live.connectors.deliveryConnector(run.project);
        if (
          !connector ||
          !this.live.connectors.active(run.project, connector.id) ||
          !['delivery.findPullRequest', 'delivery.checks'].every((hook) =>
            this.live.connectors.allows(run.project, connector.id, hook),
          )
        )
          throw new Error('Enable PR and check reads.');
        await this.live.refreshDelivery(run.id);
        const { pr, error, headSha } = run.delivery;
        if (error) throw new Error(error.message);
        if (run.status !== 'ready' || !pr?.url || pr.state !== 'OPEN' || pr.headRefOid !== headSha || run.supersededBy) continue;
        const state = pullRequestState(run);
        if (state === 'open') {
          await this.merge(policy, run);
          continue;
        }
        if (!['ci', 'changes'].includes(state)) continue;
        const key = JSON.stringify([policy.mode, pr.url, headSha, state, state === 'changes' ? pr.changesRequestedAt : null]);
        if (!this.workflows.includes(policy) || this.engine.stopping || !this.claim(key)) continue;
        if (policy.mode === 'observe') {
          this.log(policy, 'Would address ' + state + ' · ' + pr.url, run.id);
          continue;
        }
        let count = 0,
          prior = run;
        while (prior?.directorRepair) {
          count++;
          prior = this.engine.runs.find((r) => r.id === prior.previousRunId);
        }
        if (count >= 2) {
          this.log(policy, 'Needs attention · automatic repair limit', run.id);
          continue;
        }
        const next = await this.live.pullRequests.repair(run.id, state === 'changes' ? 'review' : 'ci');
        next.directorRepair = true;
        this.engine.store.save();
        this.log(policy, 'Addressing ' + state + ' · ' + pr.url, next.id);
      } catch (error) {
        this.log(policy, 'Needs attention · ' + String(error.message).slice(0, 300), run.id);
      }
    }
  }
}
