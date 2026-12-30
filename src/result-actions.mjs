import { existsSync } from 'node:fs';
import { changeFacts } from './change-summary.mjs';
import { InputError } from './engine.mjs';
import { redact } from './redact.mjs';

const offerTimeoutMs = 10_000, limits = { title: 120, text: 400, label: 40, url: 2000, memo: 4000 };
const pause = ms => new Promise(done => { setTimeout(done, ms).unref?.(); });
const keyOf = ({ connector, action }) => `${connector.id}.${action}`;
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const words = (value, limit) => typeof value === 'string' ? redact(value).replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const has = run => run.mode === 'live' && run.status === 'ready' && run.kind !== 'landing' && run.kind !== 'answer' && !run.answered && !run.localOnly && !run.supersededBy && Boolean(run.revision);
const shown = ({ state, title, detail, reason, link }) => ({ state, ...(title && { title }), ...(detail && { detail }), ...(reason && { reason }), ...(link && { link }) });

function linkOf(link) {
  if (link === undefined || link === null) return null;
  const label = words(link.label, limits.label), url = typeof link.url === 'string' && link.url.length <= limits.url && URL.canParse(link.url) ? new URL(link.url) : null;
  if (!label || !url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The plugin returned a link dispatch cannot show.');
  return { label, url: url.href };
}

// What a plugin answers is shown to the owner, so only the known parts pass, as short plain text.
export function readOutcome(value) {
  if (!isRecord(value) || !['running', 'done', 'failed'].includes(value.state)) throw new Error('The plugin did not say how it went. Check it before trying again.');
  const title = words(value.title, limits.title), detail = words(value.detail, limits.text), reason = words(value.reason, limits.text), link = linkOf(value.link);
  if (value.state === 'done' && !title) throw new Error('The plugin said it finished, but not what it did.');
  if (value.state === 'failed' && !reason) throw new Error('It did not work, and the plugin did not say why.');
  if (value.memo !== undefined && !(JSON.stringify(value.memo)?.length <= limits.memo)) throw new Error('The plugin asked dispatch to remember too much.');
  return { state: value.state, ...(title && { title }), ...(detail && { detail }), ...(reason && { reason }), ...(link && { link }), ...(value.state === 'running' && { memo: value.memo ?? null }) };
}

// The buttons plugins put on a finished change. The owner presses one; the plugin does the work and says how it went.
export class ResultActions {
  constructor(live, { followMs = 2000, limitMs = 20 * 60_000 } = {}) { this.live = live; this.followMs = followMs; this.limitMs = limitMs; this.working = new Set(); }

  #allowed(run) { return this.live.connectors.resultActions(run.project); }
  #call(run, found, step, args = [], timeoutMs) {
    const change = { ...changeFacts(run), startedAt: run.startedAt ?? run.createdAt };
    return this.live.connectors.callResult(run.project, found, step, [change, ...args], { workspace: run.workspace, timeoutMs });
  }
  #keep(run, key, record) { run.resultActions = { ...run.resultActions, [key]: record }; this.live.engine.store.save(); }

  view(run) {
    if (!has(run)) return [];
    return this.#allowed(run).flatMap(found => {
      const id = keyOf(found), saved = run.resultActions?.[id];
      if (saved?.state === 'hidden' || run.worktreeRemovedAt && saved?.state !== 'done') return [];
      return [{ id, connector: found.connector.id, plugin: found.connector.name, icon: found.connector.icon ?? null, label: found.result.label, ...(saved ? shown(saved) : { state: 'offered' }) }];
    });
  }

  busy(run) { return this.view(run).find(({ state }) => state === 'running') ?? null; }
  requireIdle(run) {
    const busy = this.busy(run);
    if (busy) throw new InputError(`${busy.label} is still running for this task. Continue once it has finished.`, 409);
  }

  // A plugin can leave its button out of a change it has nothing to do for, or show what the agent already did with its tools.
  async offer(run) {
    if (!has(run)) return;
    await Promise.all(this.#allowed(run).filter(({ result }) => result.offer).map(async found => {
      try {
        const answer = await this.#call(run, found, 'offer', [], offerTimeoutMs);
        if (answer === false) this.#keep(run, keyOf(found), { state: 'hidden' });
        else if (isRecord(answer)) this.#show(run, found, readOutcome(answer));
      } catch (error) { this.live.log(run, 'delivery', `${found.connector.name} could not prepare ${found.result.label}: ${redact(error.message)}`); }
    }));
  }

  #show(run, found, outcome) {
    this.#keep(run, keyOf(found), outcome);
    if (outcome.state === 'running') this.#track(run, found, () => outcome);
  }

  act(runId, { id } = {}) {
    const run = this.live.engine.get(runId);
    if (!has(run)) throw new InputError('Only the latest finished change of a task can do that.', 409);
    const found = this.#allowed(run).find(item => keyOf(item) === id), state = run.resultActions?.[id]?.state;
    if (!found) throw new InputError('That button is no longer available. Its switch may be off for this repository.', 409);
    if (state === 'done' || state === 'hidden') throw new InputError(`${found.result.label} is already done for this change.`, 409);
    this.requireIdle(run);
    if (this.live.openingPullRequests.has(run.id) || this.live.landings.landingOf(run)) throw new InputError('This task is being landed or opened as a pull request. Try again after that finishes.', 409);
    if (run.worktreeRemovedAt || !existsSync(run.workspace)) throw new InputError('This task no longer has its files.', 409);
    this.#keep(run, id, { state: 'running', startedAt: new Date().toISOString() });
    this.live.log(run, 'delivery', `${found.result.label} started.`);
    this.#track(run, found, async () => { await this.#unchanged(run); return this.#call(run, found, 'run'); });
    return run;
  }

  // After a landing the branch moves to what was landed, which passed its own checks.
  async #unchanged(run) {
    if (!run.landed && await this.live.tree(run) !== run.revision) throw new Error('The files changed after the checks. Send a message in this chat so they are checked again, then try again.');
  }

  #track(run, found, first) {
    const work = this.#settle(run, found, first).finally(() => this.working.delete(work));
    this.working.add(work);
  }
  async #settle(run, found, first) {
    const outcome = await this.#finish(run, found, first).catch(error => ({ state: 'failed', reason: words(error.message, limits.text) }));
    if (!outcome) return;
    this.#keep(run, keyOf(found), { ...outcome, finishedAt: new Date().toISOString() });
    this.live.log(run, 'delivery', `${found.result.label}: ${outcome.title ?? outcome.reason}`);
  }
  // Answers nothing when dispatch is stopping: the plugin's work goes on, and the next start asks about it again.
  async #finish(run, found, first) {
    const key = keyOf(found), until = Date.now() + this.limitMs;
    let outcome = readOutcome(await first());
    while (outcome.state === 'running') {
      if (!found.result.follow) throw new Error('It is still working, but the plugin offers no way to ask how it went. Check it before trying again.');
      if (Date.now() > until) throw new Error('It is taking too long. It may still finish, so check it before trying again.');
      this.#keep(run, key, { ...run.resultActions[key], memo: outcome.memo });
      await pause(this.followMs);
      if (this.live.engine.stopping) return null;
      outcome = readOutcome(await this.#call(run, found, 'follow', [outcome.memo]));
    }
    return outcome;
  }

  resume() {
    for (const run of this.live.engine.runs) for (const [key, record] of Object.entries(run.resultActions ?? {})) {
      if (record.state !== 'running') continue;
      const found = this.#allowed(run).find(item => keyOf(item) === key);
      if (found?.result.follow && record.memo !== undefined) this.#track(run, found, () => this.#call(run, found, 'follow', [record.memo]));
      else this.#keep(run, key, { state: 'failed', reason: 'dispatch stopped while this was running. It may have gone through, so check it before trying again.', finishedAt: new Date().toISOString() });
    }
  }
}
