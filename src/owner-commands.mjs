import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { InputError } from './engine.mjs';
import { redact } from './redact.mjs';

export const commandTool = {
  name: 'dispatch_command', kind: 'command', description: 'Hand the operator one shell command that only they can run: it needs sudo, their password, a sign-in or a yes from them, or must run outside your sandbox. They see it as a card, run it there with one click, type passwords themselves (you never see those), and you get whether it worked and its last output. Never print such a command and end the turn instead. Not for commands you can run yourself. Call it again for the next command, once this one worked.',
  inputSchema: { type: 'object', properties: {
    command: { type: 'string', maxLength: 4000, description: 'Exactly what runs, with /bin/sh in the working directory. No placeholders and never a secret.' },
    reason: { type: 'string', maxLength: 500, description: 'One or two plain sentences: what it does and why it is needed.' },
  }, required: ['command', 'reason'], additionalProperties: false },
};

export const commandBrief = ' When only the operator can run a command (sudo, a password, a sign-in), use dispatch_command and go on with its result.';

const limits = { command: 4000, reason: 500, output: 12_000, stopMs: 1500, secret: 4 };
export const choices = { self: 'I ran it myself', decline: 'Not now' };
// Characters that would make the command on screen differ from the one that runs.
export const deceptive = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

function checked(args) {
  const command = typeof args?.command === 'string' ? args.command.replaceAll('\r\n', '\n').trim() : '', reason = typeof args?.reason === 'string' ? args.reason.trim() : '';
  if (!command || command.length > limits.command) throw new InputError('Give one command of up to 4,000 characters.');
  if (deceptive.test(command)) throw new InputError('The command holds characters that do not show on screen. Remove them.');
  if (!reason || reason.length > limits.reason) throw new InputError('Say in one or two sentences what the command does and why.');
  return { command, reason };
}

export function withoutSecrets(text, typed = []) {
  let clean = redact(text);
  for (const secret of typed) if (secret.length >= limits.secret) clean = clean.replaceAll(secret, '[HIDDEN]');
  return { text: clean, hidden: clean !== text };
}

const fence = command => '`'.repeat(Math.max(3, ...(command.match(/`+/g) ?? []).map(ticks => ticks.length + 1)));

// A device that only shows questions still gets the whole command and both answers.
const asQuestion = ({ command, reason }) => ({ id: 'command', header: 'Run a command', question: `${reason}\n\n${fence(command)}sh\n${command}\n${fence(command)}`,
  options: [{ label: choices.self, description: 'Tell the agent it is done.' }, { label: choices.decline, description: 'Go on without it.' }] });

export class OwnerCommands {
  constructor(live) { this.live = live; }
  connect(terminals) { this.terminals = terminals; }
  get ready() { return Boolean(this.terminals); }

  async call(run, args, { signal }) {
    if (!this.ready) throw new InputError('Commands for the operator need the dispatch app.');
    if (this.live.isAway(run)) throw new InputError('The operator is away. Go on without it and list the command as work left.');
    const { command, reason } = checked(args);
    const answered = this.live.interactions.request(run, { kind: 'command', source: 'command', questions: [asQuestion({ command, reason })], command: { text: command, reason, state: 'waiting', ...this.#place() } }, signal);
    const request = run.interactions.at(-1);
    try { return this.#answer(request, await answered); }
    finally { this.#forget(request); }
  }

  async act(runId, { requestId, action, output = true }) {
    const request = this.live.interactions.pending.get(runId)?.request;
    if (!request?.command || request.id !== requestId) throw new InputError('This command is no longer waiting.', 409);
    if (action === 'run') return this.#start(this.live.engine.get(runId), request);
    if (action === 'stop') return this.#stop(request);
    if (action === 'send') return this.#send(runId, request, output === true);
    throw new InputError('Choose what to do with the command.');
  }

  // Someone at another device's screen has to know that this is not the computer in front of them.
  #place() {
    const device = this.live.providers?.device;
    return device?.staysOn ? { place: device.name } : {};
  }

  #start(run, request) {
    const { command } = request;
    if (command.state !== 'waiting') throw new InputError('This command was already started.', 409);
    const cwd = run.workspace && existsSync(run.workspace) ? run.workspace : homedir();
    const { info, finished } = this.terminals.command({ cwd, command: command.text, name: 'Command from the chat', runId: run.id, projectId: run.projectId });
    Object.assign(command, { state: 'running', terminalId: info.id, startedAt: info.createdAt });
    finished.then(result => this.#finished(run, request, result));
    this.#changed();
    return run;
  }

  #stop({ command }) {
    if (command.state !== 'running') throw new InputError('This command is not running.', 409);
    command.stopped = true;
    this.terminals.interrupt(command.terminalId, limits.stopMs);
    this.#changed();
    return { ok: true };
  }

  #finished(run, request, { code, text, typed }) {
    if (request.status !== 'pending') return;
    const { command } = request, clean = withoutSecrets(text, typed);
    Object.assign(command, { state: 'review', worked: code === 0 && !command.stopped, exitCode: code, output: clean.text.slice(-limits.output), finishedAt: new Date().toISOString() });
    if (clean.hidden) this.#changed();
    else this.#send(run.id, request, true);
  }

  #send(runId, { command }, output) {
    if (command.state !== 'review') throw new InputError('This command has not finished.', 409);
    if (!output) command.withheld = true;
    this.live.interactions.pending.get(runId).finish('answered', { ran: true });
    return { ok: true };
  }

  #answer(request, { ran, answers }) {
    const { command } = request;
    if (ran) {
      command.state = 'done';
      return { ran: true, worked: command.worked, ...(command.stopped ? { stopped: 'The operator stopped it.' } : { exitCode: command.exitCode }), output: command.withheld ? 'The operator kept the output to themselves.' : command.output };
    }
    const said = answers.command.answers[0];
    command.state = said === choices.self ? 'self' : said === choices.decline ? 'declined' : 'replied';
    if (command.state === 'self') return { ran: true, by: 'the operator, outside dispatch', note: 'Check the result yourself.' };
    if (command.state === 'declined') return { ran: false, note: 'The operator does not want this now. Go on without it, or say what cannot be done.' };
    return { ran: false, operator: said };
  }

  #forget({ command }) {
    if (command.terminalId) this.terminals.discard(command.terminalId);
    delete command.terminalId;
    this.#changed();
  }

  #changed() { this.live.engine.store.saveSoon(); }
}
