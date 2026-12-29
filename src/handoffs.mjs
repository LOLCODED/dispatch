import { randomUUID } from 'node:crypto';
import { conversationKey } from './board-state.mjs';
import { terminal } from './catalog.mjs';
import { latestRun, rootOf } from './conversations.mjs';
import { InputError } from './engine.mjs';
import { redact } from './redact.mjs';

const limits = { title: 100, prompt: 12_000, reason: 240, kept: 100, answer: 600 }, cloneCheckMs = 1500, cloneWaitMs = 180_000, terminalNameLength = 80;
const places = ['device', 'chat', 'cli', 'elsewhere'], cliProviders = ['claude', 'codex'];
const words = (value, length) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, length) : '';

export const handoffTool = {
  name: 'dispatch_handoff', kind: 'handoff', description: 'Hand work to another device, a new chat or a CLI tab, instead of giving the operator a prompt to copy. Use it when the work needs something this device lacks (another system, an app, files, a repository) or belongs in its own session. places: every device with its system, tools, signed-in providers, models and repositories. offer: a card with your prompt; the operator can change where it goes and the model, then sends it. The prompt must stand alone: the other agent knows nothing of this chat. Keep the current model unless another fits clearly better or that device cannot run it. Use elsewhere for a device that is not in places: it has no dispatch, and the card gives one line for its terminal. After an offer, end your turn.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['places', 'offer'] },
    title: { type: 'string', maxLength: limits.title }, prompt: { type: 'string', maxLength: limits.prompt },
    where: { type: 'string', enum: places }, device: { type: 'string', maxLength: 100, description: 'Its name, for device and elsewhere.' },
    provider: { type: 'string', maxLength: 40 }, model: { type: 'string', maxLength: 200 },
    repository: { type: 'string', maxLength: 200, description: 'Name of the saved repository it is about, or none. Default: the one of this chat.' },
    reason: { type: 'string', maxLength: limits.reason, description: 'One line: why there, and why this model.' },
  }, required: ['action'], additionalProperties: false },
};
export const handoffBrief = ' Never give the operator a prompt to paste into another device, chat or CLI: offer it with dispatch_handoff.';

const lastSaid = run => run.question || run.summary || '';
// A chat that stopped for a decision has still said something worth bringing back.
const outcomes = { ready: 'done', landed: 'done', planned: 'done', blocked: 'asks' };
function ended(status, text) {
  const answer = redact(String(text ?? '').trim()), outcome = outcomes[status] ?? 'failed';
  return { status: outcome, ...(outcome !== 'failed' && answer && { answer: answer.length > limits.answer ? `${answer.slice(0, limits.answer).trimEnd()}…` : answer }) };
}

export class Handoffs {
  constructor({ live, sync, servers, terminals, device, wait = ms => new Promise(resolve => setTimeout(resolve, ms).unref()) }) { Object.assign(this, { live, sync, servers, terminals, device, wait }); }

  get #state() { return this.live.engine.store.state; }
  get items() { return this.#state.handoffs ??= []; }

  async call(run, args) {
    if (args.action === 'places') return this.#places(run);
    if (args.action !== 'offer') throw new InputError('Choose places or offer.');
    return this.#offer(run, args);
  }
  async #places(run) {
    const about = ({ platform, providers = [], models = [], repositories = [], tools = [] }) => ({ system: platform, tools, providers: providers.filter(item => item.ready).map(item => item.id), models: models.map(({ provider, model }) => `${provider}/${model}`).slice(0, 40), repositories: repositories.slice(0, 100) });
    const { provider, model } = run.execution ?? {};
    return { here: { name: this.device.name, ...about(await this.sync.details.read()) }, currentModel: [provider, model].filter(Boolean).join('/'), devices: this.servers.overview().map(server => ({ name: server.name, on: server.online, mayRunChats: server.access.includes('run') && server.runs !== 'off', alwaysOn: Boolean(server.staysOn), ...about(server) })) };
  }

  #offer(run, args) {
    const title = words(args.title, limits.title), prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '', reason = words(args.reason, limits.reason);
    if (!title || !prompt || prompt.length > limits.prompt) throw new InputError('Give a title and a prompt of up to 12,000 characters.');
    if (!places.includes(args.where)) throw new InputError('Choose where it goes: device, chat, cli or elsewhere.');
    if (!reason) throw new InputError('Say in one line why it goes there.');
    const target = args.where === 'device' ? { origin: this.#server(args.device).origin } : args.where === 'elsewhere' ? { device: words(args.device, 100) || 'The other device' } : {};
    const item = { id: randomUUID(), chat: this.#chatOf(run), runId: run.id, at: new Date().toISOString(), title: redact(title), prompt: redact(prompt), reason: redact(reason), where: args.where, ...target, projectId: this.#project(run, args.repository), execution: this.#execution(run, args), state: 'offered' };
    this.#state.handoffs = [...this.items.filter(other => other.chat !== item.chat || other.state !== 'offered'), item].slice(-limits.kept);
    this.#save();
    return { offered: true, note: 'The operator sees the card. End your turn now.' };
  }
  #server(name) {
    const wanted = words(name, 100).toLowerCase(), found = this.servers.overview().find(server => server.name.toLowerCase() === wanted);
    if (!found) throw new InputError('No connected device has that name. Use places, or elsewhere for one without dispatch.');
    if (!found.access.includes('run') || found.runs === 'off') throw new InputError(`${found.name} does not run chats for this device. Its owner can allow that there.`);
    return found;
  }
  #project(run, name) {
    if (name === undefined) return run.projectId !== 'home' && this.live.projects.some(project => project.id === run.projectId) ? run.projectId : null;
    if (name.trim().toLowerCase() === 'none') return null;
    const project = this.live.projects.find(item => item.name.toLowerCase() === name.trim().toLowerCase());
    if (!project) throw new InputError('That repository is not saved on this device.');
    return project.id;
  }
  // The same model carries on unless another was named.
  #execution(run, { provider, model }) {
    const now = run.execution ?? {};
    if (!provider && !model) return now.provider ? { provider: now.provider, model: now.model ?? null, effort: now.effort ?? null } : null;
    return { provider: provider ?? now.provider, model: model?.replace(`${provider ?? now.provider}/`, '') ?? null, effort: null };
  }

  async act(id, { action, ...input }) {
    const item = this.items.find(entry => entry.id === id);
    if (!item) throw new InputError('This hand-off is no longer open.', 409);
    if (action === 'send') return this.#send(item, input);
    if (action === 'decline' && item.state === 'offered') { this.#state.handoffs = this.items.filter(entry => entry !== item); this.#save(); return { ok: true }; }
    if (action === 'return') return this.#return(item);
    throw new InputError('Choose what to do with this hand-off.');
  }
  async #send(item, { where, origin, execution, prompt, clone }) {
    if (item.state !== 'offered') throw new InputError('This was already sent.', 409);
    const input = typeof prompt === 'string' ? prompt.trim() : '';
    if (!input || input.length > limits.prompt) throw new InputError('Write a prompt of up to 12,000 characters.');
    const send = { device: () => this.#toDevice(item, { origin, execution, input, clone }), chat: () => this.#toChat(item, { execution, input }), cli: () => this.#toCli(item, { execution, input }) }[where];
    if (!send) throw new InputError('Choose where this goes.');
    item.state = 'sending';
    try { item.sent = await send(); } catch (error) { item.state = 'offered'; throw error; }
    Object.assign(item, { state: 'sent', where, prompt: input, execution: execution ?? null, sentAt: new Date().toISOString() });
    this.#save();
    if (clone === true && where === 'device') this.#cloneWhenAsked(item.id).catch(error => console.error('Cloning for a hand-off:', error.message));
    return this.#view(item);
  }
  // The id of the hand-off is the id of the chat there, so sending twice can never start it twice.
  async #toDevice({ id, projectId }, { origin, execution, input }) {
    await this.servers.submit({ id, origin, input, kind: 'auto', projectId: projectId ?? undefined, execution: execution ?? undefined });
    return { origin, device: this.servers.nameOf(origin) };
  }
  async #toChat({ projectId }, { execution, input }) {
    const run = await this.live.create({ input, projectId: projectId ?? 'auto', execution: execution ?? 'auto' }, { director: true, conversational: true, ownerAccess: true });
    return { run: run.id, device: this.device.name };
  }
  async #toCli({ projectId, title }, { execution, input }) {
    if (!cliProviders.includes(execution?.provider)) throw new InputError('A CLI tab can start with Claude Code or Codex. Choose one of them.');
    const tab = await this.terminals.start({ profile: execution.provider, access: 'standard', projectId: projectId ?? undefined, prompt: input, model: execution.model ?? undefined }, { name: title.slice(0, terminalNameLength).trim() });
    return { tab: tab.id, device: this.device.name };
  }
  // The device only says that it lacks the repository once the chat has arrived there.
  async #cloneWhenAsked(id) {
    for (const end = Date.now() + cloneWaitMs; Date.now() < end; await this.wait(cloneCheckMs)) {
      const { progress, state } = this.servers.row(id) ?? {};
      if (progress?.phase === 'blocked') return progress.blocked.clone ? this.servers.act(id, { kind: 'clone' }) : null;
      if (progress?.run || ['failed', 'finished', 'stopping'].includes(state)) return null;
    }
    return null;
  }

  async #return(item) {
    const { status, answer, name, ref } = this.#progress(item);
    if (status !== 'done' && !answer) throw new InputError('There is no answer yet.', 409);
    const run = await this.live.followup(this.#latest(item.runId).id, { input: `“${item.title}” has ended on ${name}. Read its answer with dispatch_chats (${ref}) and carry on from it.` });
    item.returned = true;
    this.#save();
    return { runId: run.id };
  }

  // An offer belongs to the reply it came with. What was sent stays where it was offered.
  list() {
    return this.items.filter(item => { const latest = this.#latest(item.runId); return latest && (item.state !== 'offered' || latest.id === item.runId); }).map(item => this.#view(item));
  }
  #view(item) {
    const { chat, sent, ...shown } = item;
    return { ...shown, ...(item.state === 'sent' && { progress: this.#progress(item) }) };
  }
  #progress({ id, sent }) {
    if (sent.tab) { const tab = this.terminals.list().find(entry => entry.id === sent.tab); return { name: 'a CLI tab', status: tab?.status === 'running' ? 'open' : 'closed', ...(tab && { href: `/sessions?open=${sent.tab}` }) }; }
    if (sent.run) { const run = this.#latest(sent.run); return run ? { name: 'a new chat', href: `/chat/${run.id}`, ref: `chat:${run.id}`, ...this.#outcome(run) } : { name: 'a new chat', status: 'gone' }; }
    return { name: sent.device, href: `/shared/${id}`, ref: `chat:${id}`, ...this.#there(id) };
  }
  #outcome(run) {
    if (run.interactions?.some(request => request.status === 'pending')) return { status: 'asks' };
    if (!terminal.has(run.status)) return { status: 'working' };
    return ended(run.status, lastSaid(run));
  }
  #there(id) {
    const row = this.servers.chats().find(chat => chat.id === id), turn = this.sync.threads().records.find(record => record.kind === 'turn' && record.id === id);
    if (turn) return ended(turn.body.status, turn.body.answer);
    if (!row) return { status: 'gone' };
    const { phase, run } = row.progress ?? {};
    if (row.state === 'failed' || phase === 'failed') return { status: 'failed' };
    if (phase === 'cloning') return { status: 'cloning' };
    if (phase === 'blocked' || run?.question) return { status: 'asks' };
    return { status: row.state === 'waiting' ? row.online ? 'sending' : 'off' : 'working' };
  }

  #latest(id) { const run = this.live.engine.runs.find(item => item.id === id); return run ? latestRun(this.live.engine.runs, run) : null; }
  #chatOf(run) { return conversationKey(rootOf(run, new Map(this.live.engine.runs.map(item => [item.id, item])))); }
  #save() { this.live.engine.store.save(); }
}
