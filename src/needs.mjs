import { plainMessage } from './agent-message.mjs';
import { answerAsk, askOf, endedAsking } from './asking.mjs';
import { conversationKey, hasPendingRequest, pullRequestState, taskState } from './board-state.mjs';
import { rootOf } from './conversations.mjs';
import { InputError } from './engine.mjs';
import { openNetworkAsk } from './network-ask.mjs';
import { providerName } from './providers.mjs';
import { redact } from './redact.mjs';
import { canRetry, retry } from './retry.mjs';
import { workflowKey, workflowTitle } from './workflow-definition.mjs';

const failing = new Set(['failed', 'blocked', 'interrupted', 'budget_exceeded']), jobTrouble = new Set(['failed', 'lost']);
const keptMs = 14 * 86_400_000, limits = { shown: 50, title: 160, why: 300 };
const cut = (text, length) => redact(plainMessage(String(text ?? '')).replace(/\s+/g, ' ').trim()).slice(0, length);

function whyOf(run) {
  if (run.usageLimit) return `${providerName(run.usageLimit.provider)} reached its usage limit.`;
  if (run.status === 'interrupted') return 'dispatch stopped while it was working.';
  return cut(run.events?.findLast(event => event.kind === run.status)?.message, limits.why) || 'It said nothing about why.';
}

// What went wrong here and nobody has looked at yet, whatever kind of work it was, with the one step that would get it going again.
export class Needs {
  constructor({ live, director, lost, clock = Date.now }) { Object.assign(this, { live, director, lost, clock }); this.#state.needsSince ??= new Date(clock()).toISOString(); }

  get #state() { return this.live.engine.store.state; }
  get #seen() { return this.#state.needsSeen ??= []; }

  broken() {
    const { runs } = this.live.engine, context = { runs, byId: new Map(runs.map(run => [run.id, run])), from: Math.max(Date.parse(this.#state.needsSince), this.clock() - keptMs) };
    const found = [...this.#chats(context), ...this.#jobs(context), ...this.#plans(context), ...this.#workflows()].filter(({ at }) => Date.parse(at) > context.from);
    return found.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limits.shown);
  }

  #item(run, byId) { const key = conversationKey(rootOf(run, byId)); return { key, ...this.#state.board?.items?.[key] }; }
  #titleOf(run, byId) { return cut(this.#item(run, byId).title ?? rootOf(run, byId).title, limits.title) || 'A chat'; }
  #isNew(run, { byId }) { const item = this.#item(run, byId); return item.seenRunId !== run.id && taskState({ latest: run, item }) === 'decision'; }

  #chats(context) {
    return context.runs.filter(run => run.mode === 'live' && !run.supersededBy && !hasPendingRequest(run)).flatMap(run => {
      const failed = failing.has(run.status) && !endedAsking(run) && !openNetworkAsk(run), ci = !failed && pullRequestState(run) === 'ci';
      if (!failed && !ci || !this.#isNew(run, context)) return [];
      return [{ key: `chat:${run.id}`, kind: 'chat', title: this.#titleOf(run, context.byId), at: run.finishedAt, run: run.id, provider: run.provider, ...(ci ? { why: 'Its checks failed on the pull request.', fix: 'repair' } : { why: whyOf(run), ...this.#fixOf(run) }) }];
    });
  }
  #fixOf(run) {
    if (run.signIn) return { fix: 'signIn' };
    const { retryAt } = run.usageLimit ?? {};
    if (!retryAt || Date.parse(retryAt) <= this.clock()) return canRetry(run) ? { fix: 'retry' } : {};
    const [other] = this.live.usageRecoveryProviders(run).filter(id => id !== run.provider);
    return { until: retryAt, ...(other && { fix: 'switch', use: other }) };
  }

  // Jobs of one purpose failed together. Once their chat has gone on since, someone has dealt with them.
  #jobs({ runs, byId }) {
    const failed = this.live.jobs.items.filter(job => jobTrouble.has(job.state) && !job.seen && !job.watch), groups = new Map(), newest = new Map();
    if (!failed.length) return [];
    for (const run of runs) { const chat = this.#item(run, byId).key; if (!(newest.get(chat) > run.createdAt)) newest.set(chat, run.createdAt); }
    for (const job of failed) {
      if (newest.get(job.chat) > job.finishedAt) continue;
      const key = `jobs:${job.chat}:${job.group ?? job.id}`;
      groups.set(key, [...groups.get(key) ?? [], job]);
    }
    return [...groups].map(([key, jobs]) => this.#jobRow(key, jobs, byId));
  }
  #jobRow(key, jobs, byId) {
    const last = jobs.at(-1), run = byId.get(last.runId), why = cut(last.problem, limits.why), many = jobs.length > 1;
    return { key, kind: 'job', title: cut(many ? last.group : last.name, limits.title), at: last.finishedAt, why: many ? `${jobs.length} jobs failed. ${why}` : why, run: last.runId, jobs: jobs.map(({ id }) => id), ...(run && { chat: this.#titleOf(run, byId), provider: run.provider }), fix: 'retry' };
  }

  #plans({ byId }) {
    return this.live.parked.list().filter(plan => ['missed', 'stuck'].includes(plan.state) && plan.since).flatMap(plan => {
      const key = `plan:${plan.id}:${plan.since}`, run = byId.get(plan.latestRunId), [first, ...more] = plan.steps.filter(step => step.on !== false);
      if (this.#seen.includes(key) || !run) return [];
      return [{ key, kind: 'plan', title: cut(first ? `${first.name}${more.length ? ` and ${more.length} more` : ''}` : this.#titleOf(run, byId), limits.title), at: plan.since, why: plan.state === 'stuck' ? cut(plan.problem, limits.why) : 'It did not run when it should have.',
        run: run.id, plan: plan.id, chat: this.#titleOf(run, byId), provider: run.provider, ...(first && { fix: 'start' }) }];
    });
  }

  // A check that did start is a chat, and shows as one.
  #workflows() {
    const latest = this.director?.latest() ?? {};
    return (this.director?.workflows ?? []).flatMap(workflow => {
      const check = latest[workflowKey(workflow)], key = `workflow:${check?.id}`;
      if (check?.attention !== 1 || check.run || this.#seen.includes(key)) return [];
      return [{ key, kind: 'workflow', title: cut(workflowTitle(workflow), limits.title), at: new Date(check.at).toISOString(), why: cut(check.message, limits.why).replace(/^Needs attention · /, ''), workflow: workflowKey(workflow), fix: 'run' }];
    });
  }

  // Chats that wait for an answer, newest first. One that was opened still waits, one that was put away does not.
  asking() {
    const { runs } = this.live.engine, byId = new Map(runs.map(run => [run.id, run])), from = this.clock() - keptMs;
    return runs.filter(run => run.mode === 'live' && !run.supersededBy).flatMap(run => {
      const ask = askOf(run), item = ask && this.#item(run, byId);
      if (!ask || Date.parse(ask.at) < from || taskState({ latest: run, item }) !== 'decision') return [];
      return [{ ...ask, key: `ask:${run.id}:${ask.id}`, kind: 'ask', title: this.#titleOf(run, byId), run: run.id, root: rootOf(run, byId).id, provider: run.provider }];
    }).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limits.shown);
  }

  missing() { return (this.lost?.list() ?? []).filter(({ key }) => !this.#seen.includes(key)); }

  async act({ key, action, answers }) {
    if (action === 'answer') return this.#answer(key, answers);
    const found = [...this.broken(), ...this.missing()].find(item => item.key === key);
    if (!found) throw new InputError('Someone already dealt with this.', 409);
    if (action === 'seen') return this.#markSeen(found);
    if (action !== 'fix' || !found.fix || found.fix === 'signIn' && !canRetry(this.live.engine.get(found.run))) throw new InputError('Open this to go on.', 409);
    return { ok: true, ...await this.#fix(found) };
  }
  async #answer(key, answers) {
    const found = this.asking().find(item => item.key === key);
    if (!found) throw new InputError('This was already answered.', 409);
    return { ok: true, run: (await answerAsk(this.live, found.run, answers)).id };
  }
  async #fix({ kind, fix, run, jobs, plan, workflow, use }) {
    if (kind === 'job') { for (const id of jobs) if (jobTrouble.has(this.live.jobs.items.find(job => job.id === id)?.state)) await this.live.jobs.act(id, 'retry'); return { run }; }
    if (kind === 'plan') return { run: (await this.live.parked.act(plan, { action: 'start' })).runId };
    if (kind === 'workflow') { await this.director.checkNow(this.director.workflows.find(item => workflowKey(item) === workflow)); return {}; }
    if (fix === 'repair') return { run: (await this.live.pullRequests.repair(run)).id };
    if (fix === 'switch') return { run: (await this.live.recoverUsage(run, { provider: use })).id };
    const { usageLimit, provider } = this.live.engine.get(run);
    const next = usageLimit && this.live.usageRecoveryProviders(this.live.engine.get(run)).includes(provider) ? await this.live.recoverUsage(run, { provider }) : await retry(this.live, run);
    return { run: next.id };
  }
  async #markSeen({ key, kind, run, jobs }) {
    if (kind === 'job') for (const id of jobs) await this.live.jobs.act(id, 'seen');
    else if (kind === 'chat') this.#see(run);
    else this.#state.needsSeen = [...this.#seen, key].slice(-200);
    this.live.engine.store.save();
    return { ok: true };
  }
  #see(id) {
    const { board, runs } = this.#state, run = runs.find(item => item.id === id), key = conversationKey(rootOf(run, new Map(runs.map(item => [item.id, item]))));
    board.items[key] = { ...board.items[key], seenRunId: id };
  }
}
