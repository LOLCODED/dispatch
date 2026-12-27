import { randomUUID } from 'node:crypto';
import { InputError } from './engine.mjs';
import { activeStatuses } from './board-state.mjs';
import { nextRun, timing, workflowKey, workflowState, workflowTitle } from './workflow-definition.mjs';
import { policies } from './workflow-policy.mjs';
import { clockIn, dateFrom, dateText, dayNames, runsPerDay } from './workflow-schedule.mjs';

const start = 'Start it', keep = 'Save it paused', decline = 'No', setting = 'director.workflows', manyRuns = 24, moved = ['times', 'days', 'monthDays', 'every', 'between', 'everyDays', 'from'];
const defaultSuccess = 'Report what was found, with evidence, and anything that could not be checked.';
const lists = (type, description, more) => ({ type: 'array', maxItems: 31, items: { type }, description, ...more });

export const workflowTool = {
  name: 'dispatch_workflow', kind: 'workflow', description: 'Work that repeats, for as long as the operator wants: "every Monday at 9", "every 2 hours", "on the 1st", "until there are 10". dispatch keeps it, also after this chat and after a restart. create or change: the operator confirms it once on a card; take the times from what they said and do not ask first. list: what exists, with its id, next time and last result. pause, resume, remove, run (now). result: only in a turn a workflow started, to say what it came to. Once at a set time, or when a job ends, is dispatch_later.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['create', 'change', 'list', 'pause', 'resume', 'run', 'remove', 'result'] },
    id: { type: 'string', maxLength: 200, description: 'Which one, from list.' },
    title: { type: 'string', maxLength: 100, description: 'A few plain words.' },
    prompt: { type: 'string', maxLength: 4000, description: 'What to do each time. A new chat reads it that knows nothing of this one: give every full path, name and detail.' },
    success: { type: 'string', maxLength: 500, description: 'When it counts as news, and when to stay quiet.' },
    times: lists('string', 'Local times, HH:MM. On weekdays unless days, monthDays, everyDays or daily says otherwise.'),
    daily: { type: 'boolean' },
    days: lists('integer', '0 Sunday to 6 Saturday.'),
    monthDays: lists('integer', '1 to 31, -1 for the last day. With days both must fit: [1,2,3,4,5,6,7] with days [1] is the first Monday.'),
    every: { type: 'integer', description: 'Minutes, 5 to 1440, instead of times.' },
    between: lists('string', 'First and last time of the day for every, e.g. ["09:00","17:00"].'),
    everyDays: { type: 'integer', description: 'Every so many days from from: 14 is every other week.' },
    from: { type: 'string', description: 'First day, YYYY-MM-DD.' }, until: { type: 'string', description: 'Last day, YYYY-MM-DD.' },
    acts: { type: 'boolean', description: 'It needs commands, the web or changes. Without it, it can only read files.' },
    command: { type: 'string', maxLength: 2000, description: 'Shell command that runs first and costs nothing (needs acts). Exit code 0: nothing to do, no agent starts. Anything else: the agent starts with its output. With every, the same output again (numbers aside) starts no second agent for a day. Use it whenever a command can tell, e.g. curl -sfo /dev/null https://example.com' },
    remind: { type: 'boolean', description: 'Only tell the operator the text in prompt, for a plain reminder. No agent starts and it costs nothing.' },
    onTime: { type: 'boolean', description: 'Skip it when dispatch was closed at that time. Otherwise it runs up to 12 hours late.' },
    model: { type: 'string', maxLength: 100, description: 'Only when the operator names one, e.g. sonnet.' },
    ends: { type: 'boolean', description: 'It waits for something and stops for good once that has happened. Say what in success.' },
    news: { type: 'boolean', description: 'result: true when the operator should be told now, false when there is nothing they asked to hear.' },
    line: { type: 'string', maxLength: 300, description: 'result: one line with what was found.' },
    finished: { type: 'boolean', description: 'result: true only when what this workflow waits for has happened. It never runs again. Your turn being done is not that.' },
  }, required: ['action'], additionalProperties: false },
};

export const workflowBrief = ' Work the operator wants again and again, or until something is true, goes in dispatch_workflow. Never set up cron, a timer, a loop that sleeps or a schedule of your own for it: those end with this chat or go unseen.';
export const workflowOffer = ' When they did not ask for a workflow but what they say shows this comes back or was noticed too late, do what they asked, then end with one plain sentence that offers it: what, how often, and when they would hear from you. Never name the tool. Offer once in a chat, not for a one-off question and not after a no. When they say yes, create it.';
export const workflowTurnBrief = policy => ` A workflow started this turn and the operator may not be here. End by calling dispatch_workflow with action result: news says whether they should be told, going by the success criteria, and line says what you found. ${policy?.ends ? 'Set finished once what it waits for has happened.' : 'It runs again at its next time.'} Never create another workflow.`;

// "Every other Friday" counts from the first Friday to come.
function counted(next) {
  if (!next.everyDays) return next;
  const { days, ...rest } = next, today = clockIn(next.zone, new Date()), start = next.from ? dateFrom(next.from) : today;
  if (days?.length !== 1 || next.everyDays % 7) return { ...next, from: dateText(start) };
  return { ...rest, from: dateText(new Date(start.getFullYear(), start.getMonth(), start.getDate() + (days[0] - start.getDay() + 7) % 7)) };
}

export class WorkflowTool {
  constructor(live) { this.live = live; }
  get #state() { return this.live.engine.store.state; }
  get #all() { return this.#state.workflows ?? []; }

  async call(run, args, { signal, readOnly = false } = {}) {
    const { action } = args;
    if (action === 'list') return { workflows: this.#all.map(policy => this.#told(policy)), ...(this.#state.directorPaused && { note: 'All workflows are paused.' }) };
    if (action === 'result') return this.#result(run, args);
    if (run.workflowKey) throw new InputError('A turn that a workflow started can only list and give its result.');
    if (readOnly) throw new InputError('This chat only reads. The operator can add a workflow on the Workflows page.');
    if (action === 'create') return this.#create(run, args, signal);
    const policy = this.#find(args.id);
    if (action === 'change') return this.#change(run, policy, args, signal);
    if (action === 'pause') return this.#save(policy, { ...policy, paused: true });
    if (action === 'run') return this.#runNow(policy);
    if (action === 'resume' || action === 'remove') return this.#confirm(run, policy, action, signal);
    throw new InputError('Choose create, change, list, pause, resume, run, remove or result.');
  }

  #find(id) {
    const policy = this.#all.find(item => workflowKey(item) === id || item.id && item.id === id);
    if (!policy) throw new InputError(`There is no workflow ${id ?? 'without an id'}. Use list to see them.`);
    return policy;
  }
  #told(policy) {
    const last = this.live.director.checks.latest(workflowKey(policy)), next = this.#state.directorPaused ? null : nextRun(policy);
    return { id: workflowKey(policy), title: workflowTitle(policy), when: timing(policy), state: workflowState(policy), ...(next && { next }), ...(last && { last: { at: new Date(last.at).toISOString(), message: last.message } }) };
  }

  #definition(args, base = {}) {
    const { action, id, model, news, line, finished, ...given } = args, schedule = moved.some(name => given[name] !== undefined) || given.daily !== undefined;
    const kept = Object.fromEntries(Object.entries(base).filter(([name]) => !['paused', 'finished'].includes(name) && !(schedule && [...moved, 'daily'].includes(name))));
    const next = { trigger: 'schedule', mode: 'active', notify: 'attention', success: defaultSuccess, ...kept, ...given, ...(model && { execution: this.#model(model) }) };
    const [policy] = policies(this.live, [counted(next)]);
    if (policy.trigger !== 'manual' && !nextRun(policy)) throw new InputError('That schedule never comes. Check its days and dates.');
    return policy;
  }
  #model(name) {
    const wanted = name.toLowerCase(), { models } = this.live.modelCatalog, called = item => [item.model, item.displayName, `${item.provider} ${item.model}`, `${item.provider}/${item.model}`].map(text => String(text).toLowerCase());
    const found = models.find(item => called(item).includes(wanted)) ?? models.find(item => called(item).some(text => text.includes(wanted)));
    if (!found) throw new InputError(`There is no model ${name}. Choose from: ${models.slice(0, 30).map(item => `${item.provider}/${item.model}`).join(', ') || 'none are loaded yet; leave model out'}.`);
    return { provider: found.provider, model: found.model };
  }
  async #create(run, args, signal) {
    if (!moved.some(name => args[name] !== undefined)) throw new InputError('Say when: times, every, or days with times.');
    const policy = this.#definition(args, { source: 'check', workspaceId: run.scope?.id ?? 'all', id: randomUUID() });
    const twin = this.#all.find(item => item.source === 'check' && !item.finished && item.prompt === policy.prompt && timing(item) === timing(policy));
    if (twin) throw new InputError(`The operator already has this one: ${workflowKey(twin)}.`, 409);
    return this.#offer(run, policy, `Start “${workflowTitle(policy)}”?`, signal);
  }
  async #change(run, policy, args, signal) {
    if (policy.source !== 'check' && ['title', 'prompt', 'success', 'command', 'acts', 'onTime', 'model', 'remind', 'ends'].some(name => args[name] !== undefined)) throw new InputError('Only the times of this one can be changed here.');
    return this.#offer(run, this.#definition(args, policy), `Change “${workflowTitle(policy)}”?`, signal, policy);
  }

  // One yes covers one definition, so all of it is on the card.
  async #offer(run, policy, question, signal, before) {
    const answer = await this.#ask(run, `${question}\n\n${this.#shown(policy)}`, [
      { label: start, description: `Next: ${this.#nextText(policy)}` }, { label: keep, description: 'Start it later on the Workflows page.' }, { label: decline, description: before ? 'Leave it as it is.' : 'Do not save it.' }], signal);
    if (answer === start) return this.#save(before, policy);
    if (answer === keep) return this.#save(before, { ...policy, paused: true });
    return { saved: false, note: answer && answer !== decline ? `The operator answered: ${answer}` : 'The operator said no. Do not offer it again unless they ask.' };
  }
  async #confirm(run, policy, action, signal) {
    const title = workflowTitle(policy), label = action === 'remove' ? 'Remove it' : 'Resume it';
    const question = action === 'remove' ? `Remove “${title}”? Work it already started goes on.` : `Resume “${title}”?\n\n${this.#shown(policy)}`;
    if (await this.#ask(run, question, [{ label, description: action === 'remove' ? 'It is gone for good.' : `Next: ${this.#nextText(policy)}` }, { label: decline, description: 'Leave it as it is.' }], signal) !== label) return { changed: false, note: 'The operator left it as it is.' };
    if (action === 'remove') return this.#save(policy, null);
    const { paused, finished, ...active } = policy;
    return this.#save(policy, active);
  }
  #nextText(policy) {
    const next = nextRun({ ...policy, paused: false });
    if (!next) return 'when you start it';
    return `${dayNames[dateFrom(next.slice(0, 10)).getDay()]} ${next}`;
  }
  #shown(policy) {
    const perDay = runsPerDay(policy), may = policy.remind ? 'It only tells you, no agent starts.' : policy.acts ? 'It may run commands, use the web and change things, with the access of your chats.' : 'It only reads files.';
    return [`${timing(policy)}. ${may}${policy.ends ? ' It stops for good once what it waits for has happened.' : ''}`, policy.prompt, policy.command && `Runs first, and starts an agent only if it fails:\n${policy.command}`,
      policy.execution && `Model: ${policy.execution.provider} ${policy.execution.model}`, perDay >= manyRuns && !policy.command && !policy.remind && `This starts an agent ${perDay} times a day.`].filter(Boolean).join('\n\n');
  }
  async #ask(run, question, options, signal) {
    const { answers } = await this.live.interactions.request(run, { kind: 'question', source: 'tool', questions: [{ id: 'workflow', header: 'Workflow', question, options }] }, signal);
    return answers?.workflow?.answers?.[0] ?? null;
  }

  // The operator may have changed the list while the card was open, so only this one is replaced.
  async #save(before, policy) {
    const key = before && workflowKey(before), current = before && this.#all.find(item => workflowKey(item) === key);
    if (before && !current) throw new InputError('This workflow is gone. Use list to see what is left.', 409);
    const others = this.#all.filter(item => item !== current), save = value => this.live.settingsRegistry.set(setting, value);
    await save(policy ? [...others, { ...policy, paused: true }] : others);
    if (!policy) return { removed: true };
    const saved = this.#find(workflowKey(policy));
    if (!policy.paused) await save(this.#all.map(item => item === saved ? { ...item, paused: false } : item));
    return { saved: true, ...this.#told(this.#find(workflowKey(policy))), note: policy.paused ? 'It is saved and paused.' : 'The operator has confirmed it. It is on, and nothing more is needed.' };
  }
  async #runNow(policy) {
    if (policy.paused) throw new InputError('It is paused. Resume it first.');
    await this.live.director.checkNow(policy);
    return { started: true, ...this.#told(policy) };
  }

  #result(run, { news, line, finished }) {
    if (!run.workflowKey || !activeStatuses.has(run.status)) throw new InputError('Only a turn that a workflow started gives a result.');
    if (typeof news !== 'boolean' || typeof line !== 'string' || !line.trim()) throw new InputError('Give news (true or false) and one line with what was found.');
    const ended = finished === true && this.#all.some(policy => workflowKey(policy) === run.workflowKey && policy.ends);
    this.live.director.checks.report(run, { news: news || ended, line: line.replace(/\s+/g, ' ').trim().slice(0, 300) });
    this.live.director.snapshot = null;
    if (ended) this.#finish(run.workflowKey);
    this.live.engine.store.save();
    return { noted: true, ...(finished === true && { note: ended ? 'This workflow has stopped for good.' : 'It goes on: this workflow was not set up to stop by itself.' }) };
  }
  #finish(key) { this.#state.workflows = this.#all.map(policy => workflowKey(policy) === key ? { ...policy, paused: true, finished: true } : policy); }
}
