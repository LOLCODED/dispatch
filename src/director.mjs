import { searchableMessage } from './agent-message.mjs';
import { isDeepStrictEqual } from 'node:util';
import { ticketConnections } from './ticket-sources.mjs';
import { clockTime } from './schedule-import.mjs';
import { ReviewEvents, ticketBinding } from './review-events.mjs';
import { InputError } from './engine.mjs';
import { pullRequestState, activeStatuses } from './board-state.mjs';
import { briefing } from './director-control.mjs';
import { workspaceOf } from './workspaces.mjs';
import { clockIn, validZone, weekdayTimes, workflowKey, workflowSources } from './workflow-definition.mjs';

const pad = (n) => String(n).padStart(2, '0');
export function slot(source, date, times, trigger, daily = false) {
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes());
  if (source === 'reviews') {
    const minutes = trigger === 'hybrid' ? 30 : 5;
    return day + ' ' + pad(date.getHours()) + ':' + pad(minutes * Math.floor(date.getMinutes() / minutes));
  }
  if (!daily && [0, 6].includes(date.getDay())) return null;
  const latest = (times ?? weekdayTimes[source]).findLast((start) => time >= start);
  return latest ? day + ' ' + latest : null;
}
export function catchupSlot(catchup, date) {
  const weekday = ![0, 6].includes(date.getDay());
  const times = [...catchup.daily, ...(weekday ? catchup.weekdays : [])].sort();
  const clock = pad(date.getHours()) + ':' + pad(date.getMinutes());
  const latest = times.findLast((time) => time <= clock);
  return latest ? [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') + ' ' + latest : null;
}
const searchFields = run => [run.title, run.summary, run.branch, run.ticketId, run.delivery?.pr?.url, run.project?.name, run.status];
const searchVersion = run => [run.events?.length ?? 0, ...searchFields(run)].join('\n');
const searchText = run => [run.input, ...(run.events ?? []).filter(event => event.kind === 'message').map(event => searchableMessage(event.message)), ...searchFields({ ...run, summary: searchableMessage(run.summary) })].filter(Boolean).join('\n').slice(0, 200000);

// Older policies remain bound to their original repository until removed.
// A workspace owns one queue. Its connector reads through a permitted
// connection. PR monitoring follows each run's own delivery connection.
export function workflowProjects(live, policy) {
  const { workspaceId, projectId } = policy;
  if (!workspaceId) return live.projects.filter(p => p.id === projectId);
  const group = live.settingsRegistry.get('desktop.workspaces').find(item => item.id === workspaceId);
  return live.router.saved.filter(p => workspaceId === 'all' || group && (!group.projectIds.length || group.projectIds.includes(p.id)));
}

function queueReader(live, policy, members) {
  const connector = live.registry.get(policy.connector);
  if (!connector || live.registry.hook(connector.id, 'workflow.scan')?.access !== 'read' ||
      live.registry.hook(connector.id, 'ticket.read')?.access !== 'read') return;
  const source = ticketConnections(live, connector, members, policy.workspaceId === 'all')
    .find(item => item.key === policy.connectionId);
  if (source && (source.read || policy.mode === 'observe')) return source.project;
}
const queuePolicy = entry => entry?.source === 'tickets' && entry.workspaceId &&
  typeof entry.connectionId === 'string' && entry.connectionId.startsWith('queue-');

// The settings API, CLI and approved tool changes all follow the same two steps.
// Only a separate, explicit resume of an unchanged definition may start it.
export function savedPolicies(live, values, previous) {
  if (!Array.isArray(values) || values.length > 100) throw new InputError('Supply up to 100 workflows.');
  const prior = new Map(previous.map(w => [workflowKey(w), w]));
  const seen = new Set();
  return values.map(entry => {
    const key = workflowKey(entry ?? {});
    if (seen.has(key)) throw new InputError('Choose one workflow per workspace and source.');
    seen.add(key);
    const current = prior.get(key);
    // An unavailable connection must never prevent pausing or deleting a workflow.
    if (current && isDeepStrictEqual(current, entry)) return current;
    if (current && isDeepStrictEqual({ ...current, paused: true }, entry)) return entry;
    const [policy] = policies(live, [entry]);
    const { paused, ...definition } = current ?? {};
    if (paused && entry.paused === false && isDeepStrictEqual(policy, definition)) return policy;
    return { ...policy, paused: true };
  });
}

export function policies(live, values) {
  if (!Array.isArray(values) || values.length > 100) throw new InputError('Supply up to 100 workflows.');
  const keys = new Set();
  return values.map((entry) => {
    const { projectId, workspaceId, source, mode, connector, connectionId, trigger } = entry ?? {};
    const custom = source === 'check', local = source === 'briefing' || custom;
    const key = workflowKey(entry ?? {});
    if (entry?.daily !== undefined && (typeof entry.daily !== 'boolean' || source === 'reviews'))
      throw new InputError('Choose daily or weekday timing for a timed workflow.');
    if (entry?.zone !== undefined && !validZone(entry.zone)) throw new InputError('Choose a known time zone.');
    if (entry?.paused !== undefined && typeof entry.paused !== 'boolean') throw new InputError('Invalid pause state.');
    if (entry?.notify !== undefined && !['attention', 'always', 'never'].includes(entry.notify))
      throw new InputError('Choose a notification preference.');
    if (custom) {
      if (typeof entry.id !== 'string' || !/^[a-f0-9-]{1,64}$/.test(entry.id) ||
          typeof entry.prompt !== 'string' || !entry.prompt.trim() || entry.prompt.length > 2000 ||
          typeof entry.success !== 'string' || !entry.success.trim() || entry.success.length > 500)
        throw new InputError('Supply an investigation and its success criteria.');
    } else if (entry?.id !== undefined) throw new InputError('Unexpected workflow ID.');
    if (local && (!workspaceId || (source === 'briefing' && mode !== 'observe'))) throw new InputError('Choose a workspace and supported mode.');
    const members = workflowProjects(live, entry ?? {});
    if (trigger !== undefined && (!['manual', 'schedule', 'hybrid', 'webhook'].includes(trigger) || ((local || source === 'alerts') && !['manual', 'schedule'].includes(trigger))))
      throw new InputError('Choose a supported workflow trigger.');
    if (
      keys.has(key) ||
      (local ? workspaceId !== 'all' && !members.length : queuePolicy(entry) ? !queueReader(live, entry, members) :
        !members.length || (workspaceId && source !== 'reviews' && !members.some(p => p.id === connectionId))) ||
      !Object.hasOwn(workflowSources, source) ||
      !['observe', 'active'].includes(mode)
    )
      throw new InputError('Choose one workflow per workspace and source, with an available connection.');
    if (
      !local && source !== 'reviews' &&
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
      ...(workspaceId ? { workspaceId, ...(!local && source !== 'reviews' && { connectionId }) } : { projectId }),
      ...(trigger && { trigger }),
      source,
      mode,
      ...(catchup && { catchup: { daily: [...catchup.daily], weekdays: [...catchup.weekdays] } }),
      ...(times && { times: [...new Set(times)].sort() }),
      ...(!local && source !== 'reviews' && { connector }),
      ...(entry.daily && { daily: true }),
      ...(entry.zone && { zone: entry.zone }),
      ...(entry.paused && { paused: true }),
      ...(entry.notify && { notify: entry.notify }),
      ...(custom && { id: entry.id, prompt: entry.prompt.trim(), success: entry.success.trim() }),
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
      CREATE TABLE IF NOT EXISTS workflow_checks (id INTEGER PRIMARY KEY, owner TEXT, at INTEGER, message TEXT, run TEXT, attention INTEGER);
      CREATE INDEX IF NOT EXISTS workflow_checks_owner ON workflow_checks(owner, id);
      CREATE VIRTUAL TABLE IF NOT EXISTS history USING fts5(id UNINDEXED, title, body);
    `);
    this.events = new ReviewEvents(this.db);
    this.db.exec('DELETE FROM history');
    this.index = new Map();
  }
  get workflows() {
    return this.engine.store.state.directorPaused ? [] : (this.engine.store.state.workflows ?? []).filter(w => !w.paused);
  }
  latest() {
    const saved = this.engine.store.state.workflows;
    if (this.snapshot && saved === this.saved) return this.snapshot;
    this.saved = saved;
    const read = this.db.prepare('SELECT * FROM workflow_checks WHERE owner=? ORDER BY id DESC LIMIT 1');
    this.snapshot = Object.fromEntries((saved ?? []).map(w => [workflowKey(w), read.get(workflowKey(w))]));
    return this.snapshot;
  }
  history(owner) {
    return this.db.prepare('SELECT * FROM workflow_checks WHERE owner=? ORDER BY id DESC LIMIT 100').all(owner);
  }
  log(policy, message, run = null, attention = false) {
    if (this.result && !this.result.attention) this.result = { message, run, attention };
    this.db
      .prepare('INSERT INTO activity(at,project,source,message,run) VALUES(?,?,?,?,?)')
      .run(Date.now(), policy.workspaceId ?? policy.projectId, policy.source, message, run);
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
      const version = searchVersion(run);
      if (this.index.get(run.id) === version) continue;
      this.db.prepare('DELETE FROM history WHERE id=?').run(run.id);
      this.db.prepare('INSERT INTO history VALUES(?,?,?)').run(run.id, run.title ?? '', searchText(run));
      this.index.set(run.id, version);
    }
    for (const id of this.index.keys())
      if (!ids.has(id)) {
        this.db.prepare('DELETE FROM history WHERE id=?').run(id);
        this.index.delete(id);
      }
    return this.db
      .prepare("SELECT id, title, snippet(history, 2, char(1), char(2), '…', 18) AS excerpt FROM history WHERE history MATCH ? ORDER BY rank LIMIT 30")
      .all(terms.map((term) => '"' + term + '"*').join(' AND '))
      .filter((row) => ids.has(row.id));
  }
  claim(key) {
    return Boolean(this.db.prepare('INSERT OR IGNORE INTO claims(key,at) VALUES(?,?)').run(key, Date.now()).changes);
  }
  claimed(key) { return Boolean(this.db.prepare('SELECT 1 FROM claims WHERE key=?').get(key)); }
  // In a shared profile the server hands each scheduled time to one device. Until it answers, the time stays open.
  async takeWindow(policy, window, key) {
    if (this.claimed(key)) return false;
    const yours = this.sharedSlot ? await this.sharedSlot(policy, window) : true;
    return yours !== null && this.claim(key) && yours;
  }
  watches(policy, run) {
    return policy.source === 'reviews' && (!run.watchKey || policy.workspaceId) && workflowProjects(this.live, policy).some(p => p.id === run.projectId) &&
      (!run.scope || !policy.workspaceId || policy.workspaceId === 'all' || run.scope.id === policy.workspaceId);
  }
  async checkNow(target = {}) {
    if (this.engine.store.state.directorPaused) throw new InputError('Workflows are paused.', 409);
    if (this.busy || this.engine.stopping) throw new InputError('A check is already running or the service is stopping.', 409);
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw new InputError('Choose an enabled workflow.');
    if (Object.keys(target).length === 0) return this.tick(new Date(), true);
    const selected = this.workflows.find(policy => isDeepStrictEqual(policy, target));
    if (!selected) throw new InputError('Workflow changed. Refresh before checking it.', 409);
    await this.tick(new Date(), true, false, selected);
  }
  async tick(now = new Date(), manual = false, eventsOnly = false, selected = null) {
    if (this.engine.store.state.directorPaused || this.busy || this.engine.stopping) return;
    this.busy = true;
    try {
      // A targeted check must never drain another workspace's pending notifications.
      const pending = selected ? [] : this.events.due(now.getTime());
      for (const policy of selected ? [selected] : this.workflows) {
        if (!this.workflows.includes(policy) || this.engine.stopping) break;
        const { workspaceId, projectId, source, mode, trigger } = policy;
        const owner = workspaceId ?? projectId;
        const members = workflowProjects(this.live, policy);
        if (trigger === 'manual' && !manual) continue;

        const clock = clockIn(policy.zone, now);
        const window = !eventsOnly && trigger !== 'webhook' && slot(source, clock, policy.times, trigger, policy.daily);
        const scheduled = manual || (window && await this.takeWindow(policy, window, [owner, policy.id ?? source, mode, window].join(':')));
        const notified = trigger !== 'schedule' && (source === 'reviews'
          ? pending.some(event => !event.run.startsWith('tickets:'))
          : source === 'tickets' && pending.some(event => event.run === 'tickets:' + workspaceId && event.sha === ticketBinding(policy)));
        if (!scheduled && !notified) continue;
        this.result = { message: 'No new activity', attention: false };
        try {
          if (!members.length && !queuePolicy(policy) && !(workspaceId === 'all' && ['briefing','check'].includes(source)))
            throw new Error('Reconnect a repository in this workspace.');
          if (source === 'briefing') {
            const scope = workspaceOf(this.live, workspaceId === 'all' ? undefined : workspaceId);
            const summary = briefing(this.engine, undefined, scope);
            const decision = summary.rows.find(row => row.state === 'Needs you');
            this.log(policy, summary.message, decision?.id, Boolean(decision));
          } else if (source === 'check') {
            await this.investigate(policy);
          } else if (source === 'reviews') {
            await this.review(policy, scheduled ? null : pending);
            if (scheduled && policy.catchup) {
              const due = catchupSlot(policy.catchup, clock);
              for (const project of members) {
                if (!this.workflows.includes(policy) || this.engine.stopping) break;
                if (!manual && !(due && this.claim([project.id, 'inbox', due].join(':')))) continue;
                try { await this.inbox(policy, project); }
                catch (error) { this.log(policy, project.name + ' · ' + String(error.message).slice(0, 300), null, true); }
              }
            }
          } else {
            const project = queuePolicy(policy) ? queueReader(this.live, policy, members) : members.find(p => p.id === (policy.connectionId ?? projectId));
            if (!project) throw new Error('Choose a connection in this workspace.');
            await this.scan(policy, project, now);
          }
        } catch (error) {
          this.log(policy, 'Needs attention · ' + String(error.message).slice(0, 300), null, true);
        } finally {
          const { message, run, attention } = this.result;
          this.result = null;
          this.snapshot = null;
          this.db.prepare('INSERT INTO workflow_checks(owner,at,message,run,attention) VALUES(?,?,?,?,?)')
            .run(workflowKey(policy), Date.now(), message, run ?? null, Number(attention));
        }
      }
      for (const event of pending) this.events.complete(event);
    } finally {
      this.busy = false;
    }
  }
  async investigate(policy) {
    if (policy.mode === 'observe') return this.log(policy, 'Would investigate · ' + policy.prompt.slice(0, 165));
    const owner = workflowKey(policy);
    const existing = this.engine.runs.find(r => r.workflowKey === owner && activeStatuses.has(r.status));
    if (existing) return this.log(policy, 'Already in progress', existing.id);
    const run = await this.live.create({
      projectId: 'auto', workspaceId: policy.workspaceId === 'all' ? undefined : policy.workspaceId,
      kind: 'answer', execution: 'auto', localOnly: true,
      input: ['Investigate read-only. Report findings with evidence and identify missing access.', policy.prompt,
        'Success criteria', policy.success].join('\n'),
    }, { director: true, workflow: policy });
    run.workflowKey = owner;
    this.engine.store.save();
    this.log(policy, 'Investigation started', run.id);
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
    const { source, mode, connector } = policy, projectId = project.id;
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
      if (source === 'tickets' && mode === 'active') {
        const match = service.identify(item.input, project);
        if (!match.ref || (queuePolicy(policy) && match.connector !== connector))
          throw new Error('Enable the matching ticket connection.');
      }
      if (this.engine.runs.some(run => run.input === item.input || run.ticket?.sourceUrl === item.input) ||
          this.engine.store.state.tasks?.some(task => task.input?.includes(item.input))) continue;
      if (mode === 'observe') {
        this.log(policy, 'Would pick up · ' + item.input.slice(0, 165), null, true);
        return;
      }
      if (!this.workflows.includes(policy) || this.engine.stopping) return;
      if (queuePolicy(policy) && !queueReader(this.live, policy, workflowProjects(this.live, policy)))
        throw new Error('Ticket connection changed during scan.');
      if (!policy.workspaceId && this.engine.runs.some((run) => run.projectId === projectId && activeStatuses.has(run.status))) {
        this.log(policy, 'Waiting for current owner');
        return;
      }
      if (!this.claim(key)) continue;
      let run;
      try {
        run = await this.live.create(
          {
            projectId: source === 'tickets' && policy.workspaceId ? 'auto' : projectId,
            workspaceId: policy.workspaceId === 'all' ? undefined : policy.workspaceId,
            input: item.input,
            kind: source === 'alerts' ? 'answer' : 'change',
            execution: 'auto',
          },
          { workflow: policy, ...(source === 'tickets' && policy.workspaceId && { ticketReader: project }) },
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
  async review(policy, pending) {
    for (const run of this.live.pullRequests.watched({ linked: Boolean(policy.workspaceId) }).filter(run => this.watches(policy, run))) {
      if (!this.workflows.includes(policy) || this.engine.stopping) return;
      if (pending && !pending.some((e) => e.run === (run.watchKey ?? run.id) && e.sha === run.delivery.headSha)) continue;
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
        if (run.watchKey) {
          // The linked view shares the delivery record with the owner. Never
          // apply a linked head's CI output to the primary repository.
          await this.live.delivery.refresh(run, run.project);
          this.engine.store.save();
        } else await this.live.refreshDelivery(run.id);
        const { pr, error, headSha } = run.delivery;
        if (error) throw new Error(error.message);
        if (run.status !== 'ready' || !pr?.url || pr.state !== 'OPEN' || pr.headRefOid !== headSha || run.supersededBy) continue;
        const state = pullRequestState(run);
        if (!['ci', 'changes'].includes(state)) continue;
        const key = JSON.stringify([policy.mode, pr.url, headSha, state, state === 'changes' ? pr.changesRequestedAt : null]);
        if (!this.workflows.includes(policy) || this.engine.stopping || !this.claim(key)) continue;
        if (run.watchKey) {
          this.log(policy, 'Linked PR needs attention · ' + state + ' · ' + pr.url, run.id, true);
          continue;
        }
        if (policy.mode === 'observe') {
          this.log(policy, 'Would address ' + state + ' · ' + pr.url, run.id, true);
          continue;
        }
        let count = 0,
          prior = run;
        while (prior?.directorRepair) {
          count++;
          prior = this.engine.runs.find((r) => r.id === prior.previousRunId);
        }
        if (count >= 2) {
          this.log(policy, 'Needs attention · automatic repair limit', run.id, true);
          continue;
        }
        const next = await this.live.pullRequests.repair(run.id, state === 'changes' ? 'review' : 'ci');
        next.directorRepair = true;
        this.engine.store.save();
        this.log(policy, 'Addressing ' + state + ' · ' + pr.url, next.id);
      } catch (error) {
        this.log(policy, 'Needs attention · ' + String(error.message).slice(0, 300), run.id, true);
      }
    }
  }
}
