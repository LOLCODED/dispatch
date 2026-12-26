import { approvalModes } from './approval-modes.mjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afkAnswers } from './afk.mjs';
import { InputError } from './engine.mjs';
import { modelChoice, selectExecution } from './execution.mjs';
import { providerName } from './providers.mjs';

const maxWorking = 4, reportCharacters = 20_000;
// Codex gives up on a tool call after ten minutes, so one wait ends well before that and can be repeated.
const longestWaitMs = 8 * 60_000;

export const agentTool = {
  name: 'dispatch_agent', kind: 'agent', description: 'Give parts of the work to an agent of another provider or model. start: returns ids at once while they work, in this same workspace and with this turn\'s access; they do not see this conversation, so the prompt must say everything. wait: their reports, or who is still working after 8 minutes; then wait again. Ending your turn stops them, so wait first.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['start', 'wait'] },
    agents: { type: 'array', minItems: 1, maxItems: maxWorking, items: { type: 'object', properties: {
      provider: { type: 'string', enum: ['codex', 'claude', 'cursor', 'opencode', 'pi', 'local-models'] },
      model: { type: 'string', maxLength: 100, description: 'Name or id. Omit for the default.' }, effort: { type: 'string', maxLength: 20 },
      title: { type: 'string', maxLength: 100, description: 'Short and plain; the operator sees it.' }, prompt: { type: 'string', maxLength: 12000 },
    }, required: ['provider', 'title', 'prompt'], additionalProperties: false } },
    ids: { type: 'array', items: { type: 'string' }, description: 'For wait. Omit for all.' },
  }, required: ['action'], additionalProperties: false },
};

const helperBrief = 'You are helping another agent with one part of its task. It and other helpers may be working in this same folder, so change only what your part needs and do not commit. Nobody can answer questions: decide and say what you chose. Finish with a short report of what you did and found.\n\nYOUR PART:\n';
const statusOf = { cancelled: 'stopped', failed: 'failed' };
const plain = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function helperExecution({ provider, model, effort }, models) {
  const own = models.filter(item => item.provider === provider);
  if (!model) {
    const usual = selectExecution('auto', models, provider);
    return { provider, model: usual.model, effort: effort ?? usual.effort };
  }
  if (!own.length) return { provider, model, effort: effort ?? null };
  const wanted = plain(model), names = item => [plain(item.model), plain(item.displayName)];
  const exact = own.filter(item => names(item).includes(wanted)), found = exact.length ? exact : own.filter(item => names(item).some(name => name.includes(wanted)));
  if (found.length !== 1 && !exact.length) throw new InputError(`${found.length ? 'Several models match' : 'No model matches'} “${model}”. ${providerName(provider)} has: ${(found.length ? found : own).slice(0, 20).map(item => item.model).join(', ')}.`);
  return modelChoice({ provider, model: found[0].model, effort }, models);
}

// Agents of any enabled provider that work on a part of a run beside its own agent, until that turn ends.
export class AgentHelpers {
  constructor(live, { waitMs = longestWaitMs } = {}) { this.live = live; this.waitMs = waitMs; this.turns = new WeakMap(); }
  others(run) {
    const own = run.execution?.provider ?? 'codex', ids = this.live.providers.enabledIds();
    return this.live.subagents && ids.length > 1 ? ids.filter(id => id !== own) : [];
  }
  helpersOf(run) {
    if (!this.turns.has(run)) this.turns.set(run, new Map());
    return this.turns.get(run);
  }
  async call(run, args, options) {
    if (args.action === 'wait') return this.wait(run, args.ids, options.signal);
    if (args.action !== 'start' || !Array.isArray(args.agents) || !args.agents.length) throw new InputError('Give the agents to start.');
    const helpers = this.helpersOf(run), working = [...helpers.values()].filter(helper => !helper.result).length;
    if (working + args.agents.length > maxWorking) throw new InputError(`At most ${maxWorking} agents work at once. Wait for one to finish.`);
    const ready = args.agents.map(agent => this.checked(run, agent));
    return { started: ready.map(agent => this.start(run, agent, options)), next: 'Call wait before you end your turn.' };
  }
  checked(run, agent) {
    const { provider, title, prompt } = agent;
    if (![title, prompt].every(value => typeof value === 'string' && value.trim())) throw new InputError('Give each agent a title and a prompt.');
    const adapter = this.live.providers.adapter(provider), refused = this.live.sandboxRefusal(run, provider) ?? this.live.linkedAccessRefusal(run, provider);
    if (refused) throw new InputError(refused);
    return { title, prompt, adapter, execution: helperExecution(agent, this.live.modelCatalog.models) };
  }
  start(run, { title, prompt, adapter, execution }, { signal, readOnly }) {
    const id = `helper-${randomUUID().slice(0, 8)}`, stop = new AbortController(), helper = { title, stop, result: null };
    this.helpersOf(run).set(id, helper);
    this.live.recordTool(run, { id, name: 'Agent', phase: 'started', input: { description: title, prompt, ...execution } });
    helper.done = this.work(run, id, adapter, { execution, readOnly, prompt: helperBrief + prompt, signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal })
      .then(result => { helper.result = result; });
    return { id, title };
  }
  async work(run, id, adapter, options) {
    const { live } = this;
    let result;
    try {
      const { available, authenticated, detail } = await adapter.capabilities();
      if (!available || !authenticated) throw new Error(detail);
      result = await adapter.run({ workspace: run.workspace, sessionId: null, interactive: !options.readOnly, ...(live.engine.desktop && { desktop: true }), ...live.turnReach(run, options.readOnly), ...options, subagents: false,
        onQuestion: async questions => ({ answers: afkAnswers(questions).answers }), ...this.approvals(run, options),
        onSession: (session, model) => { if (model) live.recordTool(run, { id, name: 'Agent', phase: 'status', model }); },
        onLimits: limits => live.observeLimits(options.execution.provider, limits), onTool: event => this.record(run, id, event),
        onEvent: (kind, text) => { if (kind === 'message') this.record(run, id, { phase: 'said', text }); } });
    } catch (error) { result = { outcome: options.signal.aborted ? 'cancelled' : 'failed', summary: String(error.message ?? error) }; }
    const status = statusOf[result.outcome] ?? 'completed', report = String(result.summary ?? '').slice(0, reportCharacters);
    live.recordTool(run, { id, name: 'Agent', phase: 'completed', agentStatus: status, isError: status === 'failed', output: report });
    if (result.usage || result.cumulativeUsage) live.recordUsage(run, live.turnUsage(run, result, null));
    return { status, report };
  }
  // A helper asks the operator through its owner's chat, and only in a turn that may ask.
  approvals(run, { execution, readOnly, signal }) {
    const { live } = this;
    if (readOnly || !approvalModes.includes(live.runAccess(run))) return { onToolApproval: async () => false };
    return {
      onToolApproval: async request => (await live.sensitiveWrites.call(run, request, { signal })).behavior === 'allow',
      ...(live.providers.contract(execution.provider).permissionPrompts === 'tool' && { tools: live.toolCalls.permissionOnly(run, { signal, readOnly }) }),
    };
  }
  record(run, id, event) {
    const inside = value => `${id}/${value}`;
    this.live.recordTool(run, { ...event, ...(event.id && { id: inside(event.id) }), parentId: event.parentId ? inside(event.parentId) : id });
  }
  async wait(run, ids, signal) {
    const helpers = this.helpersOf(run), wanted = ids?.length ? ids : [...helpers.keys()], unknown = wanted.filter(id => !helpers.has(id));
    if (unknown.length || !wanted.length) throw new InputError(unknown.length ? `Unknown agent: ${unknown.join(', ')}.` : 'No agent was started in this turn.');
    const clock = new AbortController();
    await Promise.race([Promise.all(wanted.map(id => helpers.get(id).done)), sleep(this.waitMs, null, { signal: signal ? AbortSignal.any([signal, clock.signal]) : clock.signal }).catch(() => {})]);
    clock.abort();
    const share = Math.floor(reportCharacters / wanted.length);
    return { agents: wanted.map(id => { const { title, result } = helpers.get(id); return { id, title, status: result?.status ?? 'working', ...(result && { report: result.report.slice(0, share) }) }; }) };
  }
  async stop(run) {
    const helpers = [...this.turns.get(run)?.values() ?? []];
    this.turns.delete(run);
    for (const helper of helpers) helper.stop.abort();
    await Promise.all(helpers.map(helper => helper.done));
  }
}
