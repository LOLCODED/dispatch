import { randomUUID } from 'node:crypto';
import { activeStatuses, conversationKey, returned, taskState } from './board-state.mjs';
import { latestRun, rootOf } from './conversations.mjs';
import { InputError } from './engine.mjs';

const limits = { reason: 300, name: 120, note: 160, steps: 12, title: 200, aheadMs: 2 * 366 * 86_400_000 };
export const graceMs = 10 * 60_000, busyMs = 60 * 60_000, keptMs = 24 * 60 * 60_000;
const refusalsBeforeQuiet = 2, offerSetting = 'desktop.offerLater';
const marked = new Set(['waiting', ...returned]);
const openStates = new Set(['offered', 'waiting', 'due', 'missed', 'stuck']);

export const laterTool = {
  name: 'dispatch_later', kind: 'later', description: 'Offer to park this chat until a set time, when the operator wants the work later ("not tonight", "next Monday"), it waits for something with a known date, or it is long and needs nobody. They get a card with the time and the steps, and choose: you do the ticked steps then without them, a reminder, or neither. It starts nothing. Call it last, once, then end your turn with one short sentence and do not repeat the steps.',
  inputSchema: { type: 'object', properties: {
    at: { type: 'string', description: 'Local date and time, YYYY-MM-DDTHH:MM. Use what the operator said; otherwise the most sensible moment.' },
    reason: { type: 'string', maxLength: limits.reason, description: 'One plain sentence: why this time.' },
    steps: { type: 'array', minItems: 1, maxItems: limits.steps, description: 'What is left to do, in order.', items: { type: 'object', properties: {
      name: { type: 'string', maxLength: limits.name, description: 'A few plain words.' },
      note: { type: 'string', maxLength: limits.note, description: 'How long it takes or what it affects.' },
      password: { type: 'boolean', description: 'It needs sudo, a password or a sign-in.' },
      leave: { type: 'boolean', description: 'It cannot be undone, or others see it: left unticked for the operator to decide.' },
    }, required: ['name'], additionalProperties: false } },
    asked: { type: 'boolean', description: 'The operator asked for this themselves.' },
  }, required: ['at', 'reason', 'steps'], additionalProperties: false },
};

export const laterBrief = (plan, now = new Date()) => ` When the operator wants this later, or it would better wait, offer a time with dispatch_later. It is now ${localTime(now)}, ${now.toLocaleDateString('en-US', { weekday: 'long' })}.${plan ? ` This chat is parked until ${localTime(new Date(plan.at))}; to change that, offer the new time.` : ''}`;

const pad = value => String(value).padStart(2, '0');
export const localTime = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export function timeAhead(value, now) {
  const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) throw new InputError('Give a date and time, such as 2027-01-04T09:00.');
  if (at <= now) throw new InputError('That time has already passed. Choose a later one.');
  if (at - now > limits.aheadMs) throw new InputError('Choose a time within the next two years.');
  return at.toISOString();
}

const words = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';

function stepsFrom(list) {
  if (!Array.isArray(list) || !list.length || list.length > limits.steps) throw new InputError(`Give 1 to ${limits.steps} steps.`);
  return list.map(item => {
    const name = words(item?.name, limits.name), note = words(item?.note, limits.note);
    if (!name) throw new InputError('Name every step in a few words.');
    return { name, ...(note && { note }), ...(item.password === true && { password: true }), on: item.leave !== true };
  });
}

function ticked(steps, chosen) {
  if (chosen === undefined) return steps;
  if (!Array.isArray(chosen) || !chosen.every(index => Number.isInteger(index) && index >= 0 && index < steps.length)) throw new InputError('Choose steps from this plan.');
  return steps.map((step, index) => ({ ...step, on: chosen.includes(index) }));
}

const listed = steps => steps.map((step, index) => `${index + 1}. ${step.name}${step.password ? ' (needs the operator’s password)' : ''}${step.early ? ' (started earlier; check whether it is done)' : ''}`).join('\n');

export function startMessage(steps, { alone }) {
  const chosen = steps.filter(step => step.on), left = steps.filter(step => !step.on);
  return [`Do ${chosen.length === 1 ? 'this step' : 'these steps'} of the parked plan now, in order:\n${listed(chosen)}`,
    left.length ? `Leave these alone:\n${left.map(step => `- ${step.name}`).join('\n')}` : '',
    'First check that everything the steps need is there and what is already done. If something is missing, change nothing and say what.',
    'If a step fails, retry only what is safe to repeat, then stop before the next one.',
    alone ? 'The operator may not be here. Where a step needs their password, hand them the command and wait.' : '',
    'End with what was done and what was not.'].filter(Boolean).join('\n\n');
}

export class ParkedChats {
  constructor(live, { clock = () => new Date() } = {}) { this.live = live; this.clock = clock; this.ready = false; this.starting = new Set(); }

  get #state() { return this.live.engine.store.state; }
  get items() { return this.#state.parked ??= []; }
  get suggests() { return this.live.settingsRegistry.get(offerSetting) !== 'never'; }
  list() { return this.items.filter(item => this.#shows(item)).map(item => ({ ...item, latestRunId: this.#latest(item).id, ...this.#place() })); }
  // What the chat's own row shows, on its latest turn only.
  markFor(run) {
    const plan = run.supersededBy || !this.items.length ? null : this.items.find(item => marked.has(item.state) && item.chat === this.#chatOf(run));
    return plan ? { state: plan.state, at: plan.at } : undefined;
  }
  planFor(run) { return this.items.find(item => item.chat === this.#chatOf(run) && item.state === 'waiting'); }

  call(run, args) {
    if (!this.ready) throw new InputError('Parking a chat needs the dispatch app.');
    const asked = args?.asked === true, chat = this.#chatOf(run), declined = this.items.some(item => item.chat === chat && item.state === 'declined');
    if (!asked && !this.suggests) throw new InputError('The operator turned these offers off. Go on without one.');
    if (!asked && declined) throw new InputError('The operator already said no in this chat. Do not offer it again unless they ask.');
    const reason = words(args?.reason, limits.reason);
    if (!reason) throw new InputError('Say in one sentence why this time.');
    const item = { id: randomUUID(), chat, runId: run.id, reason, steps: stepsFrom(args.steps), at: timeAhead(args.at, this.clock()), state: 'offered', createdAt: this.clock().toISOString() };
    this.#state.parked = [...this.items.filter(other => other.chat !== chat || !['offered', 'declined'].includes(other.state)), item];
    this.#save();
    return { offered: true, note: 'The operator sees the card. End your turn now.' };
  }

  async act(id, { action, at, steps } = {}) {
    const item = this.items.find(entry => entry.id === id);
    if (item?.state === 'started' && action === 'drop') { this.#remove(item); return { ok: true }; }
    if (!item || !openStates.has(item.state)) throw new InputError('This plan is no longer open.', 409);
    if (action === 'park' || action === 'remind') return this.#park(item, action, at, steps);
    if (action === 'start') { item.steps = ticked(item.steps, steps); return this.#startNow(item); }
    if (action === 'step') return this.#stepNow(item, steps);
    if (action === 'decline') return this.#decline(item);
    if (action === 'drop') { this.#remove(item); return { ok: true }; }
    throw new InputError('Choose what to do with this plan.');
  }

  // A reminder is still useful late. Work is not started late without asking: the moment it was meant for has passed.
  async tick(now = this.clock()) {
    this.#prune();
    for (const item of this.items.filter(entry => entry.state === 'waiting' && Date.parse(entry.at) <= now)) await this.#due(item, now);
  }

  async #due(item, now) {
    if (item.mode === 'remind') return this.#set(item, 'due');
    if (now - Date.parse(item.at) > (item.busy ? busyMs : graceMs)) return this.#set(item, 'missed');
    if (this.#state.directorPaused) { if (!item.held) { item.held = true; this.#save(); } return; }
    if (activeStatuses.has(this.#latest(item).status)) { if (!item.busy) { item.busy = true; this.#save(); } return; }
    await this.#start(item, { alone: true }).catch(() => {});
  }

  #park(item, action, at, steps) {
    const chosen = ticked(item.steps, steps), when = timeAhead(at ?? item.at, this.clock());
    if (action === 'park' && !chosen.some(step => step.on)) throw new InputError('Tick at least one step.');
    for (const key of ['busy', 'held', 'problem']) delete item[key];
    Object.assign(item, { steps: chosen, at: when, mode: action === 'park' ? 'start' : 'remind', moved: (item.moved ?? 0) + Number(returned.has(item.state)) });
    this.#state.parkRefusals = 0;
    this.#state.parked = this.items.filter(entry => entry === item || entry.chat !== item.chat);
    this.#set(item, 'waiting');
    return item;
  }

  async #decline(item) {
    this.#state.parkRefusals = (this.#state.parkRefusals ?? 0) + 1;
    this.#set(item, 'declined');
    if (this.#state.parkRefusals >= refusalsBeforeQuiet) { this.#state.parkRefusals = 0; await this.live.settingsRegistry.set(offerSetting, 'never'); }
    return { ok: true, quiet: !this.suggests };
  }

  async #startNow(item) {
    if (!item.steps.some(step => step.on)) throw new InputError('Tick at least one step.');
    return this.#start(item, { alone: false });
  }

  async #start(item, { alone }) {
    if (this.starting.has(item.id)) throw new InputError('This is already starting.', 409);
    this.starting.add(item.id);
    try {
      const run = await this.live.followup(this.#latest(item).id, { input: startMessage(item.steps, { alone }) }, { planned: true });
      if (alone) { item.startedAt = this.clock().toISOString(); this.#set(item, 'started'); }
      else this.#remove(item);
      return { runId: run.id };
    } catch (error) {
      if (alone) { item.problem = String(error.message).slice(0, 300); this.#set(item, 'stuck'); }
      throw error;
    } finally { this.starting.delete(item.id); }
  }

  // One step before leaving, such as the one that needs a password. The plan keeps its time.
  async #stepNow(item, chosen) {
    const steps = ticked(item.steps, chosen), step = steps.find(entry => entry.on);
    if (!step || steps.filter(entry => entry.on).length !== 1 || step.early) throw new InputError('Choose one step that has not started.');
    const run = await this.live.followup(this.#latest(item).id, { input: `Do only this step of the plan now: ${step.name}. ${step.password ? 'Hand the operator the command, because it needs their password. ' : ''}The rest stays planned; do not offer another time.` }, { planned: true });
    item.steps[steps.indexOf(step)].early = true;
    item.runId = run.id;
    this.#save();
    return { runId: run.id };
  }

  #place() {
    const device = this.live.providers?.device;
    return device?.staysOn ? { place: { name: device.name, staysOn: true } } : {};
  }
  #chatOf(run) { return conversationKey(rootOf(run, new Map(this.live.engine.runs.map(item => [item.id, item])))); }
  #latest(item) {
    const root = this.live.engine.runs.find(run => run.id === item.runId);
    return root ? latestRun(this.live.engine.runs, root) : null;
  }
  // An offer belongs to the reply it came with. Once the talk moves on, it is gone.
  #shows(item) {
    const latest = this.#latest(item);
    if (!latest || item.state === 'declined') return false;
    if (item.state === 'offered') return latest.id === item.runId;
    return item.state !== 'started' || ['active', 'queued', 'decision'].includes(taskState({ latest })) || this.clock() - Date.parse(item.startedAt) < keptMs;
  }
  #prune() {
    const kept = this.items.filter(item => item.state === 'declined' ? this.#latest(item) : this.#shows(item));
    if (kept.length !== this.items.length) { this.#state.parked = kept; this.#save(); }
  }
  #set(item, state) { item.state = state; this.#save(); }
  #remove(item) { this.#state.parked = this.items.filter(entry => entry !== item); this.#save(); }
  #save() { this.live.engine.store.save(); }
}
