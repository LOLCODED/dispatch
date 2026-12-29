import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { InputError } from './engine.mjs';
import { workspaceOf } from './workspaces.mjs';
import { TerminalProfiles } from './terminal-profiles.mjs';
import { shellDirectories } from './shell-directories.mjs';
import { terminal } from './catalog.mjs';
import { CliSessions } from './cli-sessions.mjs';
import { openEventStream } from './event-stream.mjs';
import { installerFor } from './provider-setup.mjs';
import { providerName } from './providers.mjs';
import { promptIn } from './terminal-prompt.mjs';
import { terminalText } from './terminal-text.mjs';

export { commandFor } from './terminal-profiles.mjs';

// A quiet PTY can still be doing work. Report output activity separately
// from the process lifecycle and never infer task completion from silence.
export function terminalActivity(item, now = Date.now()) {
  if (item.info.status === 'exited') return item.info.exitCode === 0 ? 'Completed' : 'Exited';
  if (item.prompt) return 'Input likely';
  return now - item.lastOutput < 5000 ? 'Running' : 'Quiet';
}

export function promptVisible(data) {
  try { return promptIn(JSON.parse(data).spans); } catch { return false; }
}

function rememberSecret({ typed, frame }, input) {
  if (!typed) return;
  let hides = false;
  try { hides = JSON.parse(frame).secret === true; } catch { return; }
  if (!hides) { typed.line = ''; return; }
  for (const character of input) {
    if (character === '\r' || character === '\n') { if (typed.line) typed.lines.push(typed.line); typed.line = ''; }
    else if (character === '\x7f') typed.line = typed.line.slice(0, -1);
    else typed.line += character;
  }
}

const identifyEvery = 5000;

// Both CLIs take their first message as the last argument.
function promptArguments({ profile, prompt, model, plain }) {
  if (!plain || !['claude', 'codex'].includes(profile) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12_000) throw new InputError('Only a new session of Claude Code or Codex can start with a message.');
  if (model !== undefined && !/^[\w.:@/[\]-]{1,200}$/.test(model)) throw new InputError('Unknown model.');
  return [...(model ? ['--model', model] : []), '--', prompt];
}

export class Terminals {
  sessions = new Map();
  constructor(engine, resources) {
    this.engine = engine;
    this.profiles = new TerminalProfiles(engine.live?.providers, { hosted: engine.hosted === true });
    this.earlier = new CliSessions({ projects: () => engine.store?.state.projects ?? [] });
    this.executable = join(resources, 'dispatch-terminal');
  }
  list() {
    return [...this.sessions.values()].map(item => {
      if (item.frame && item.sampledAt !== item.lastOutput) {
        item.prompt = promptVisible(item.frame);
        item.sampledAt = item.lastOutput;
      }
      return { ...item.info, activity: terminalActivity(item) };
    });
  }
  async start({ projectId, runId, profile, access, history, workspaceId, login = false, prompt, model }, { away = false, name } = {}) {
    if (login && (login !== true || access !== 'standard' || history || projectId || runId)) throw new InputError('Sign in from home with CLI defaults.');
    const command = await this.profiles.resolve(profile, { login, away, access, history: history === true });
    const sessionId = profile === 'claude' && !login && !history ? randomUUID() : undefined;
    if (sessionId) command.push('--session-id', sessionId);
    if (prompt !== undefined) command.push(...promptArguments({ profile, prompt, model, plain: !login && !history }));
    if (this.engine.stopping) throw new InputError('Service is stopping.', 503);
    const scope = workspaceOf(this.engine.live, workspaceId);
    const run = runId && this.engine.get(runId);
    if (run && (run.kind === 'answer' || !run.baseSha || run.shadow || !terminal.has(run.status) || run.supersededBy || run.worktreeRemovedAt))
      throw new InputError('Choose a stopped, current worktree.');
    const project = this.engine.store.state.projects.find((p) => p.id === projectId);
    if (scope && (run || projectId) && !scope.projectIds.includes(run?.projectId ?? projectId))
      throw new InputError('Choose a folder in this workspace.');
    const cwd = run ? run.workspace : projectId ? project?.repositoryPath : homedir();
    if (!cwd) throw new InputError('Choose an existing project.');
    return this.#launch(cwd, command, { profile, access, sessionId, workspaceId: scope?.id,
      projectId: run?.projectId ?? project?.id, runId, name: login ? 'Sign in' : name || run?.title || project?.name || 'Home' }, login);
  }
  // Continues a session of Claude Code or Codex in the folder it belongs to. One that is already open here is not started twice.
  async resume(id, workspaceId) {
    const session = await this.earlier.find(id), { cwd, cli } = session;
    const current = () => [...this.sessions.values()].find(({ info }) => info.sessionId === id && info.status === 'running')?.info;
    if (current()) return current();
    if (!existsSync(cwd)) throw new InputError('The folder of this session is gone, so it cannot continue.', 409);
    const command = await this.profiles.resolve(cli, { access: 'standard', history: id });
    if (this.engine.stopping) throw new InputError('Service is stopping.', 503);
    const project = this.engine.store.state.projects.find(({ repositoryPath }) => repositoryPath === cwd);
    return current() ?? this.#launch(cwd, command, { profile: cli, access: 'standard', sessionId: id, projectId: project?.id,
      workspaceId: workspaceOf(this.engine.live, workspaceId)?.id, name: project?.name ?? (cwd === homedir() ? 'Home' : basename(cwd)) });
  }
  // Runs the installer where the owner can watch it. The page shows this same command before it is asked for.
  install(id) {
    const { command, guide } = installerFor(id);
    if (!command) throw new InputError(`Install it by hand: ${guide}`);
    return this.#launch(homedir(), ['/bin/sh', '-c', command], { profile: 'shell', access: 'standard', name: `Install ${providerName(id)}` }, true, id);
  }
  connection({ command, name }) {
    return this.#launch(homedir(), ['/bin/sh', '-c', command], { profile: 'shell', access: 'standard', name });
  }
  // Runs one command the owner chose to run. What they type while it hides its input stays in memory only, to keep it out of the answer.
  command({ cwd, command, ...details }) {
    const info = this.#launch(cwd, ['/bin/sh', '-c', command], { ...details, profile: 'shell', access: 'standard', command: true });
    const item = this.get(info.id);
    item.typed = { line: '', lines: [] };
    return { info, finished: new Promise(resolve => item.child.once('close', code => setImmediate(() => resolve({ code, text: terminalText(item.frame), typed: item.typed.lines })))) };
  }
  interrupt(id, patienceMs) {
    const { child, info } = this.get(id);
    if (info.status !== 'running') return;
    this.control(id, { input: '\x03' });
    setTimeout(() => { if (info.status === 'running') child.kill(); }, patienceMs).unref();
  }
  discard(id) { if (this.sessions.has(id)) this.control(id, { close: true }); }
  shells(runId) {
    const directories = shellDirectories(this.engine, this.engine.get(runId));
    const ids = new Set(directories.filter(d => !d.error).map(d => d.id));
    return { directories, sessions: this.list().filter(s => s.chatShell && ids.has(s.directoryId)) };
  }
  async startShell(runId, input) {
    const { directoryId, additional = false } = input;
    if (Object.keys(input).some(key => !['directoryId', 'additional'].includes(key)) ||
        typeof directoryId !== 'string' || typeof additional !== 'boolean')
      throw new InputError('Choose a working directory from this conversation.');
    // Resolve only the host shell, never a provider, its access flags or its
    // session. Re-read the run after the async lookup, immediately before spawn.
    const command = await this.profiles.resolve('shell', { access: 'standard' });
    if (this.engine.stopping) throw new InputError('Service is stopping.', 503);
    const run = this.engine.get(runId);
    const directory = shellDirectories(this.engine, run).find(d => d.id === directoryId && !d.error);
    if (!directory) throw new InputError('This working directory is no longer available. Reopen Terminal to refresh.', 409);
    if (!additional) {
      const existing = [...this.sessions.values()].find(({ info }) => info.directoryId === directoryId && info.status === 'running');
      if (existing) return existing.ready;
    }
    return this.#launch(directory.path, command, { profile: 'shell', access: 'standard', chatShell: true,
      workspaceId: run.scope?.id, runId, projectId: directory.projectId, directoryId, name: directory.name });
  }
  // Knowing the session lets its tab continue after a restart.
  async #identify(item, cwd) {
    const { info } = item, open = [...this.sessions.values()].map(other => other.info), now = Date.now();
    if (info.profile !== 'codex' || info.sessionId || now < (item.identifyAt ?? 0)) return;
    item.identifyAt = now + identifyEvery;
    if (open.some(other => other !== info && other.profile === 'codex' && other.status === 'running' && !other.sessionId)) return;
    const id = await this.earlier.begun('codex', cwd, Date.parse(info.createdAt), open.map(other => other.sessionId)).catch(() => undefined);
    if (id) info.sessionId = id;
  }
  #launch(cwd, [command, ...args], details, login = false, provider = details.profile) {
    if (this.sessions.size >= 40) throw new InputError('Close an existing session first.');
    const id = randomUUID(), info = { ...details, id, createdAt: new Date().toISOString(), status: 'running' };
    const env = { ...process.env };
    for (const key of ['DISPATCH_DESKTOP', 'DISPATCH_DATA_DIR', 'PORT']) delete env[key];
    const child = spawn(this.executable, ['28', '100', command, ...args], { cwd, stdio: 'pipe', env });
    const item = { info, child, frame: null, lastOutput: Date.now(), clients: new Set() };
    this.sessions.set(id, item);
    // The helper sends its first frame only after opening the PTY. Report a
    // failed launch to this selection without discarding its successful peers.
    const ready = info.chatShell && Promise.withResolvers();
    const timeout = ready && setTimeout(() => child.kill(), 10000);
    if (ready) item.ready = ready.promise;
    const send = (data) => {
      if (ready && !item.frame) {
        clearTimeout(timeout);
        ready.resolve(info);
      }
      item.frame = data;
      item.lastOutput = Date.now();
      this.#identify(item, cwd);
      // Parsing the entire screen on every frame is expensive during output bursts.
      if (!item.sampledAt || item.lastOutput - item.sampledAt >= 250) {
        item.prompt = promptVisible(data);
        item.sampledAt = item.lastOutput;
      }
      for (const client of item.clients) client.frame(data);
    };
    let error = '';
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => {
      error = (error + chunk).slice(-600);
    });
    createInterface({ input: child.stdout }).on('line', send);
    child.once('error', (e) => {
      error = e.message;
    });
    child.once('close', (code) => {
      if (ready && !item.frame) {
        clearTimeout(timeout);
        this.sessions.delete(id);
        ready.reject(new InputError('Could not open the host shell. Check the shell and terminal helper, then retry.', 503));
      }
      if (login) this.profiles.invalidate(provider);
      info.status = 'exited';
      info.exitCode = code;
      info.result = error || 'Exited with status ' + code;
      for (const client of item.clients) client.exit();
      item.clients.clear();
    });
    return item.ready ?? info;
  }
  get(id) {
    const item = this.sessions.get(id);
    if (!item) throw new InputError('Session no longer exists.', 404);
    return item;
  }
  subscribe(id, res) {
    this.get(id);
    this.stream([id], res, false);
  }
  // Multiple panes share a single HTTP connection so streams cannot starve
  // input, resize and other requests on hosts using HTTP/1.
  stream(ids, res, multiplex = true) {
    if (multiplex && (!ids.length || ids.length > 40 || new Set(ids).size !== ids.length || !ids.every(id => /^[a-f0-9-]{1,64}$/.test(id))))
      throw new InputError('Choose up to 40 distinct terminals.');
    openEventStream(res);
    res.write(': attached\n\n');
    const attached = new Map(), pending = new Set();
    // Each frame is a complete snapshot. Coalesce output under backpressure
    // but always deliver the latest frame of every pane, including quiet ones.
    res.on('drain', () => {
      for (const client of pending) {
        if (res.writableNeedDrain) break;
        pending.delete(client);
        client.frame(client.item.frame);
      }
    });
    res.on('close', () => { for (const [item, client] of attached) item.clients.delete(client); });
    for (const id of ids) {
      const item = this.sessions.get(id);
      const client = {
        item,
        frame: data => {
          if (res.writableNeedDrain) return pending.add(client);
          const payload = multiplex ? '{"id":"' + id + '","frame":' + data + '}' : data;
          res.write('data: ' + payload + '\n\n');
        },
        exit: () => {
          attached.delete(item);
          pending.delete(client);
          if (multiplex) res.write('data: {"id":"' + id + '","exit":true}\n\n');
          else res.end(`event: exit\ndata: ${JSON.stringify({ exitCode: item?.info.exitCode })}\n\n`);
        },
      };
      if (item?.frame) client.frame(item.frame);
      if (item?.info.status !== 'running') client.exit();
      else {
        item.clients.add(client);
        attached.set(item, client);
      }
    }
  }
  control(id, data) {
    const item = this.get(id);
    if (typeof data.name === 'string') {
      if (!data.name.trim() || data.name.length > 80) throw new InputError('Choose a name up to 80 characters.');
      item.info.name = data.name.trim();
    } else if (data.close === true) {
      if (item.info.status === 'running') item.child.kill();
      this.sessions.delete(id);
    } else {
      if (!item.child.stdin.writable || item.child.stdin.writableNeedDrain) throw new InputError('Terminal unavailable.', 409);
      if (data.input) { rememberSecret(item, data.input); item.prompt = false; }
      item.child.stdin.write(JSON.stringify(data) + '\n');
    }
    return { ok: true };
  }
  close() {
    for (const id of this.sessions.keys()) this.control(id, { close: true });
  }
}
