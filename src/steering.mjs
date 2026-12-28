import { conversationKey } from './board-state.mjs';
import { terminal } from './catalog.mjs';
import { isOver, stateOf } from './chat-reader.mjs';
import { latestRun, rootOf } from './conversations.mjs';
import { InputError } from './engine.mjs';
import { isOpen } from './jobs/tool.mjs';
import { Once } from './once.mjs';
import { deceptive } from './owner-commands.mjs';
import { redact } from './redact.mjs';

const limits = { text: 12_000, reason: 300 }, idShape = /^[a-f0-9-]{36}$/;
const labels = { message: 'Send it', stop: 'Stop it', stopJob: 'Stop the job', retryJob: 'Try it again' };
export const notNow = 'Not now';

export const steerTool = {
  name: 'dispatch_steer', kind: 'steer', description: 'Change something in another chat of the operator, on this device or a connected one, without them going there: message (tell it something or give it new instructions), stop (end its turn), stopJob or retryJob (one of its background jobs). Offer it yourself when what you read there calls for it, such as a failed job or a chat that waits for an answer you both know. They see a card with exactly what will happen, can change the words, and do it with one click; you get whether it worked. Take ref, and the id of a job, from dispatch_chats and read the chat first. Not for this chat, and not for a new piece of work: that is dispatch_handoff.',
  inputSchema: { type: 'object', properties: {
    ref: { type: 'string', maxLength: 300 },
    action: { type: 'string', enum: Object.keys(labels) },
    text: { type: 'string', maxLength: limits.text, description: 'For message: the words as the operator would write them there. That agent knows nothing of this chat.' },
    job: { type: 'string', maxLength: 36 },
    reason: { type: 'string', maxLength: limits.reason, description: 'One plain sentence for the operator: why, and what it changes.' },
  }, required: ['ref', 'action', 'reason'], additionalProperties: false },
};
export const steerBrief = ' Never send the operator to another chat or device to say or stop something: offer it with dispatch_steer.';

function checkedText(value) {
  const text = typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '';
  if (!text || text.length > limits.text) throw new InputError('Write a message of up to 12,000 characters.');
  if (deceptive.test(text)) throw new InputError('The message holds characters that do not show on screen. Remove them.');
  return text;
}

const asked = { message: ({ title, text }) => `Send this to “${title}”?\n\n${text}`, stop: ({ title }) => `Stop “${title}”?`, stopJob: ({ title, job }) => `Stop “${job.name}” of “${title}”?`, retryJob: ({ title, job }) => `Try “${job.name}” of “${title}” again?` };
// A device that only shows questions still says exactly what happens, and can answer.
const asQuestion = steer => ({ id: 'steer', header: 'Another chat', question: `${steer.reason}\n\n${asked[steer.action](steer)} (${steer.device})`, options: [{ label: labels[steer.action], description: 'Does it there now.' }, { label: notNow, description: 'Nothing changes there.' }] });

// Lets an agent offer a change to another chat. Only the operator's click makes it happen.
export class Steering {
  once = new Once();
  constructor({ live, reader, servers }) { Object.assign(this, { live, reader, servers }); }

  async call(run, args, { signal }) {
    if (this.live.isAway(run)) throw new InputError('The operator is away. Go on without it and list it as work left.');
    const reason = typeof args.reason === 'string' ? args.reason.replace(/\s+/g, ' ').trim().slice(0, limits.reason) : '';
    if (!Object.hasOwn(labels, args.action)) throw new InputError('Choose message, stop, stopJob or retryJob.');
    if (!reason) throw new InputError('Say in one sentence why.');
    const target = await this.#target(run, args.ref), steer = { action: args.action, reason: redact(reason), ...target.shown, ...this.#what(args, target), state: 'waiting' };
    const answered = this.live.interactions.request(run, { kind: 'steer', source: 'steer', questions: [asQuestion(steer)], steer }, signal), request = run.interactions.at(-1);
    return this.#answer(request, await answered);
  }

  async #target(run, ref) {
    const talk = await this.reader.open(ref), { runs } = this.live.engine;
    if (talk.kind !== 'chat') throw new InputError('Only a dispatch chat can be changed from here. This is a CLI session or a tab.');
    if (!talk.state) throw new InputError(`The device that runs this chat${talk.device ? `, ${talk.device},` : ''} cannot be reached from here now.`, 409);
    const id = talk.ref.split(':').at(-1), own = !talk.origin && runs.find(item => item.id === id);
    if (own && this.#chatOf(own) === this.#chatOf(run)) throw new InputError('That is this chat.');
    if (talk.origin && !this.servers.overview().find(({ origin }) => origin === talk.origin)?.access.includes('manage')) throw new InputError(`${talk.device} lets this device read its chats, not change them. The operator can allow that on ${talk.device} under Settings, Devices.`, 403);
    return { talk, shown: { ref: talk.ref, title: redact(talk.title), cli: talk.cli, device: talk.device, working: !isOver(talk.state), ...(talk.origin && { origin: talk.origin }), ...(talk.href && { href: talk.href }) } };
  }
  #what({ action, text, job: id }, { talk }) {
    if (action === 'message') return { text: redact(checkedText(text)) };
    if (action === 'stop') { if (isOver(talk.state)) throw new InputError('That chat is not working on anything now. A background job is stopped with stopJob.', 409); return {}; }
    const job = talk.jobs?.find(item => item.id === id);
    if (!job) throw new InputError('Give the id of one of its background jobs, as dispatch_chats shows them.');
    if (isOpen(job) !== (action === 'stopJob')) throw new InputError(action === 'stopJob' ? 'That job has already ended.' : 'That job is still going.', 409);
    return { job: { id: job.id, name: job.name } };
  }

  // A device that cannot be reached leaves the card as it was, so the same click can be tried again.
  async act(runId, { requestId, text }) {
    const request = this.live.interactions.pending.get(runId)?.request;
    if (!request?.steer || request.id !== requestId) throw new InputError('This is no longer waiting.', 409);
    await this.#carryOut(request, text);
    this.live.interactions.pending.get(runId)?.finish('answered', { sent: true });
    return { ok: true };
  }
  async #carryOut({ id: key, steer }, text) {
    if (steer.state !== 'waiting') throw new InputError('This is already on its way.', 409);
    if (steer.action === 'message' && text !== undefined) steer.text = checkedText(text);
    steer.state = 'sending'; this.#changed();
    const input = { key, action: steer.action, ...(steer.text && { text: steer.text }), ...(steer.job && { job: steer.job.id }) }, id = steer.ref.split(':').at(-1);
    try {
      await (steer.origin ? this.servers.steer(steer.origin, id, input) : this.perform(id, input));
      steer.state = 'done';
    } catch (error) { steer.state = 'waiting'; throw error; } finally { this.#changed(); }
  }
  async #answer(request, { sent, answers }) {
    const { steer } = request, said = answers?.steer.answers[0];
    if (said === labels[steer.action]) await this.#carryOut(request);
    if (sent || steer.state === 'done') return { done: true, device: steer.device, ...(steer.text && { sent: steer.text }), ...(steer.action === 'message' && { note: `Read the answer with dispatch_chats (${steer.ref}), or wait for it with watch of dispatch_job.` }) };
    steer.state = said === notNow ? 'declined' : 'replied'; this.#changed();
    return said === notNow ? { done: false, note: 'The operator does not want this now.' } : { done: false, operator: said };
  }

  // What the device that has the chat does with it, once for each key.
  perform(id, { key, ...input } = {}) {
    if (!idShape.test(key ?? '')) throw new InputError('Unsupported request.');
    return this.once.do(key, () => this.#perform(id, input));
  }
  async #perform(id, { action, text, job }) {
    const { runs } = this.live.engine, run = runs.find(item => item.id === id && item.mode === 'live');
    if (!run) throw new InputError('This chat is not on that device.', 409);
    const latest = latestRun(runs, run), over = terminal.has(latest.status);
    if (action === 'message') await (over ? this.live.followup(latest.id, { input: checkedText(text) }) : this.live.interrupt(latest.id, { input: checkedText(text) }));
    else if (action === 'stop') { if (over) throw new InputError('This chat has already ended.', 409); this.live.engine.cancel(latest.id, 'Stopped from another chat.'); }
    else if (action === 'stopJob' || action === 'retryJob') await this.#job(this.#chatOf(run), job, action === 'stopJob' ? 'stop' : 'retry');
    else throw new InputError('Unsupported request.');
    this.live.engine.store.save();
    return { state: stateOf(latestRun(runs, run)) };
  }
  async #job(chat, id, action) {
    if (!this.live.jobs.items.some(item => item.id === id && item.chat === chat)) throw new InputError('That job does not belong to this chat.', 409);
    await this.live.jobs.act(id, action);
  }

  #chatOf(run) { return conversationKey(rootOf(run, new Map(this.live.engine.runs.map(item => [item.id, item])))); }
  #changed() { this.live.engine.store.saveSoon(); }
}
