import { spawn } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { descendants, runProcess } from '../process.mjs';
import { processStarted, sameProcess } from '../process-identity.mjs';
import { fullEnvironment } from '../shell-environment.mjs';

const killAfterMs = 3000, startMs = 10_000;
// The exit code is renamed into place, so a half-written one is never read.
const wrapper = `printf '%s' "$$" > "$1/pid"
export DISPATCH_SCREEN="$1/screen.jpg" DISPATCH_TAPS="$1/taps.jsonl"
/bin/sh "$1/command" > "$1/log" 2>&1 < /dev/null
printf '%s' "$?" > "$1/exit.part" && mv "$1/exit.part" "$1/exit"
`;
const numberIn = path => { try { const value = Number(readFileSync(path, 'utf8')); return Number.isSafeInteger(value) ? value : null; } catch { return null; } };
const unitOf = id => `dispatch-job-${id}`;

// systemd stops everything a service started along with it. A unit of its own is what lets a job outlive dispatch there.
async function startUnit({ id, folder, cwd, execute }) {
  if (process.platform !== 'linux') return false;
  const { PATH } = fullEnvironment(), args = ['--user', '--collect', '--quiet', `--unit=${unitOf(id)}`, `--working-directory=${cwd}`, `--setenv=PATH=${PATH}`, '/bin/sh', join(folder, 'run'), folder];
  return (await execute('systemd-run', args, { timeoutMs: startMs })).exitCode === 0;
}

function startDetached({ folder, cwd }) {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', [join(folder, 'run'), folder], { cwd, detached: true, stdio: 'ignore', env: fullEnvironment() });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(child.pid); });
  });
}

// Runs one command that belongs to nobody: not to the turn that asked for it, and not to dispatch.
export class JobRunner {
  constructor(root, { units = true, execute = runProcess } = {}) { Object.assign(this, { root, units, execute }); }
  folder(id) { return join(this.root, id); }
  pagePath(id) { return join(this.root, `${id}.html`); }
  savePage(id, html) { mkdirSync(this.root, { recursive: true, mode: 0o700 }); writeFileSync(this.pagePath(id), html, { mode: 0o600 }); }
  page(id) { return existsSync(this.pagePath(id)) ? readFileSync(this.pagePath(id), 'utf8') : null; }

  screen(id) { return { picture: join(this.folder(id), 'screen.jpg'), taps: join(this.folder(id), 'taps.jsonl') }; }
  makeFolder(id) {
    const folder = this.folder(id);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(this.screen(id).taps, '', { mode: 0o600 });
    return folder;
  }

  async start({ id, command, cwd }) {
    const folder = this.makeFolder(id);
    writeFileSync(join(folder, 'command'), command, { mode: 0o600 });
    writeFileSync(join(folder, 'run'), wrapper, { mode: 0o600 });
    if (this.units && await startUnit({ id, folder, cwd, execute: this.execute })) return { unit: true };
    const pid = await startDetached({ folder, cwd });
    return { unit: false, pid, pidStarted: processStarted(pid) };
  }

  exitOf(id) { return existsSync(join(this.folder(id), 'exit')) ? numberIn(join(this.folder(id), 'exit')) : null; }
  // An exit code can land between the two looks, so it is read again before a job counts as lost.
  look({ id, pid = null, pidStarted = null, startedAt }) {
    const exitCode = this.exitOf(id);
    if (exitCode !== null) return { state: 'over', exitCode };
    const found = pid ?? numberIn(join(this.folder(id), 'pid')), started = pidStarted ?? (found && processStarted(found));
    if (!found) return Date.now() - Date.parse(startedAt) < startMs ? { state: 'running' } : { state: 'lost' };
    if (sameProcess(found, started)) return { state: 'running', pid: found, pidStarted: started };
    const late = this.exitOf(id);
    return late === null ? { state: 'lost' } : { state: 'over', exitCode: late };
  }

  async stop({ id, unit, pid, pidStarted }) {
    if (unit) { await this.execute('systemctl', ['--user', 'stop', unitOf(id)], { timeoutMs: 100_000 }); return; }
    if (!sameProcess(pid, pidStarted)) return;
    const owned = new Set([pid]), signal = name => {
      for (const child of descendants(pid)) owned.add(child);
      try { process.kill(-pid, name); } catch { /* The group is gone. */ }
      for (const one of owned) try { process.kill(one, name); } catch { /* Already gone. */ }
    };
    signal('SIGTERM');
    setTimeout(() => signal('SIGKILL'), killAfterMs).unref();
  }

  tail(id, bytes) {
    const path = join(this.folder(id), 'log');
    if (!existsSync(path)) return '';
    const handle = openSync(path, 'r');
    try {
      const { size } = fstatSync(handle), buffer = Buffer.alloc(Math.min(size, bytes));
      readSync(handle, buffer, 0, buffer.length, size - buffer.length);
      return buffer.toString('utf8');
    } finally { closeSync(handle); }
  }
  forget(id) { rmSync(this.folder(id), { recursive: true, force: true }); rmSync(this.pagePath(id), { force: true }); }
}
