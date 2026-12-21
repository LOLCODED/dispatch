import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { InputError } from './engine.mjs';
import { workspaceOf } from './workspaces.mjs';
import { terminal } from './catalog.mjs';

const profiles = {
  shell: [process.env.SHELL || '/bin/zsh', '-l'],
  codex: ['codex'],
  claude: ['claude'],
  grok: ['grok'],
  cursor: ['agent'],
  opencode: ['opencode'],
  pi: ['pi'],
};
export function commandFor(profile, access, history = false) {
  if (history) {
    if (access !== 'standard' || !['codex', 'claude'].includes(profile)) throw new InputError('History requires a supported CLI with default access.');
    return profile === 'codex' ? ['codex', 'resume'] : ['claude', '--resume'];
  }
  if (!Object.hasOwn(profiles, profile)) throw new InputError('Unknown terminal profile.');
  const args = profiles[profile];
  if (access === 'standard') return args;
  if (profile === 'codex') {
    if (access === 'full') return [...args, '--sandbox', 'danger-full-access', '--ask-for-approval', 'never'];
    if (access === 'workspace' || access === 'read-only')
      return [...args, '--sandbox', access === 'workspace' ? 'workspace-write' : access, '--ask-for-approval', 'never'];
  }
  if (profile === 'claude' && access === 'full') return [...args, '--permission-mode', 'bypassPermissions'];
  throw new InputError('This profile does not support that access mode.');
}

// A quiet PTY can still be doing work. Report output activity separately
// from the process lifecycle and never infer task completion from silence.
export function terminalActivity(item, now = Date.now()) {
  if (item.info.status === 'exited') return item.info.exitCode === 0 ? 'Completed' : 'Exited';
  if (item.prompt) return 'Input likely';
  return now - item.lastOutput < 5000 ? 'Running' : 'Quiet';
}

export function promptVisible(data) {
  try {
    const { spans } = JSON.parse(data);
    const tail = spans.slice(-24).map(s => s[2]).join(' ').trim().slice(-300);
    return /\[y\/n\]|\(y\/n\)|press enter to (?:confirm|continue)|do you want to (?:proceed|allow)|allow once|esc to cancel.*enter to confirm/i.test(tail);
  } catch { return false; }
}

export class Terminals {
  sessions = new Map();
  constructor(engine, resources) {
    this.engine = engine;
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
  async start({ projectId, runId, profile, access, history, workspaceId }) {
    if (this.sessions.size >= 40) throw new InputError('Close an existing session first.');
    const [command, ...args] = commandFor(profile, access, history === true);
    const scope = workspaceOf(this.engine.live, workspaceId);
    const run = runId && this.engine.get(runId);
    if (run && (run.kind === 'answer' || !run.baseSha || run.shadow || !terminal.has(run.status) || run.supersededBy || run.worktreeRemovedAt))
      throw new InputError('Choose a stopped, current worktree.');
    const project = this.engine.store.state.projects.find((p) => p.id === projectId);
    if (scope && (run || projectId) && !scope.projectIds.includes(run?.projectId ?? projectId))
      throw new InputError('Choose a folder in this workspace.');
    const cwd = run ? run.workspace : projectId ? project?.repositoryPath : homedir();
    if (!cwd) throw new InputError('Choose an existing project.');
    const id = randomUUID(),
      info = { id, profile, access, createdAt: new Date().toISOString(), workspaceId: scope?.id, projectId: run?.projectId ?? project?.id, runId, name: run?.title || project?.name || 'Home', status: 'running' };
    const env = { ...process.env };
    for (const key of ['DISPATCH_DESKTOP', 'DISPATCH_DATA_DIR', 'PORT']) delete env[key];
    const child = spawn(this.executable, ['28', '100', command, ...args], { cwd, stdio: 'pipe', env });
    const item = { info, child, frame: null, lastOutput: Date.now(), clients: new Set() };
    this.sessions.set(id, item);
    const send = (data) => {
      item.frame = data;
      item.lastOutput = Date.now();
      // Parsing the entire screen on every frame is expensive during output bursts.
      if (!item.sampledAt || item.lastOutput - item.sampledAt >= 250) {
        item.prompt = promptVisible(data);
        item.sampledAt = item.lastOutput;
      }
      for (const res of item.clients) if (!res.writableNeedDrain) res.write('data: ' + data + '\n\n');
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
      info.status = 'exited';
      info.exitCode = code;
      info.result = error || 'Exited with status ' + code;
      for (const res of item.clients) res.end('event: exit\ndata: {}\n\n');
      item.clients.clear();
    });
    return info;
  }
  get(id) {
    const item = this.sessions.get(id);
    if (!item) throw new InputError('Session no longer exists.', 404);
    return item;
  }
  subscribe(id, res) {
    const item = this.get(id);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(': attached\n\n');
    if (item.frame) res.write('data: ' + item.frame + '\n\n');
    if (item.info.status !== 'running') return res.end('event: exit\ndata: {}\n\n');
    item.clients.add(res);
    res.on('close', () => item.clients.delete(res));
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
      if (data.input) item.prompt = false;
      item.child.stdin.write(JSON.stringify(data) + '\n');
    }
    return { ok: true };
  }
  close() {
    for (const id of this.sessions.keys()) this.control(id, { close: true });
  }
}
