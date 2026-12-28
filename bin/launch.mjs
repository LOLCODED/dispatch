#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { root } from '../src/app-assets.mjs';
import { connectService, LocalServices, quitServices, runningEndpoint } from '../src/devices/local-services.mjs';
import { processAlive, programOf, sameProcess } from '../src/process-identity.mjs';
import { restartForUpdate } from '../src/updates/device-updates.mjs';
import { Installation } from '../src/updates/installation.mjs';
import { openApp, placeApp, resourcesIn } from '../src/updates/mac-app.mjs';
import { switchVersion } from '../src/updates/switch.mjs';

const usage = `node bin/launch.mjs host --origin https://your-private-host [--port 4318] [--data-dir <path>]
    Runs a server from its installed version, and starts it again on a new version after an update.
node bin/launch.mjs app-switch --data-dir <path>
    Used by the app itself to move to a version it downloaded.`;
const mac = process.platform === 'darwin', stepMs = 200, answerMs = 90_000, windowMs = 60_000, leaveMs = 8000;

async function until(read, limitMs, problem) {
  for (const end = Date.now() + limitMs; Date.now() < end; await delay(stepMs)) { const value = await read(); if (value) return value; }
  throw new Error(problem);
}

async function buildOf({ port, token }) {
  const response = await fetch(`http://127.0.0.1:${port}/api/host/version`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) }).catch(() => null);
  return response?.ok ? (await response.json()).build : null;
}

// A server's process is this one's child, so whatever keeps this one running, such as Docker or systemd, needs no change.
class HostLauncher {
  constructor(installation, dataDir, args) { Object.assign(this, { installation, dataDir, args }); }
  run(build) {
    const folder = this.installation.version(build);
    this.child = spawn(this.installation.node(build), ['bin/host.mjs', 'start', ...this.args], { cwd: folder, stdio: 'inherit', env: { ...process.env, DISPATCH_LAUNCHER: '1' } });
    this.left = new Promise(done => { this.child.once('exit', (code, signal) => done(signal ? 1 : code)); this.child.once('error', () => done(1)); });
  }
  async start(build) {
    if (this.stopping) throw new Error('It was told to stop.');
    this.run(build);
    const { child } = this;
    let gone = false;
    this.left.then(() => { gone = true; });
    await until(async () => {
      if (gone) throw new Error('It stopped while starting.');
      const endpoint = runningEndpoint(this.dataDir);
      return endpoint?.pid === child.pid && await buildOf(endpoint) === build;
    }, answerMs, 'It did not answer.');
  }
  async stop() {
    this.child.kill('SIGTERM');
    const timer = setTimeout(() => this.child.kill('SIGKILL'), leaveMs);
    await this.left; clearTimeout(timer);
  }
  async serve() {
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { this.stopping = true; this.child?.kill(signal); });
    for (;;) {
      if (this.installation.pending) await switchVersion(this.installation, { dataDir: this.dataDir, start: build => this.start(build), stop: () => this.stop(), interrupted: () => this.stopping }).catch(error => { if (!this.stopping) throw error; });
      else this.run(this.installation.current);
      const code = await this.left;
      if (this.stopping || code !== restartForUpdate) return code;
    }
  }
}

// macOS does not say when a process started, so its program tells whether the id was handed out again.
const isApp = ({ pid, started }) => sameProcess(pid, started) && (!mac || programOf(pid).endsWith('/Dispatch.app/Contents/MacOS/Dispatch'));
const appProcess = dataDir => { try { const app = JSON.parse(readFileSync(join(dataDir, 'app.json'), 'utf8')); return isApp(app) ? app : null; } catch { return null; } };
async function closeApp(dataDir) {
  const app = appProcess(dataDir);
  if (!app) return false;
  process.kill(app.pid, 'SIGTERM');
  await until(() => !processAlive(app.pid), leaveMs, 'still there').catch(() => { if (processAlive(app.pid)) process.kill(app.pid, 'SIGKILL'); });
  return true;
}

async function switchApp(installation, dataDir) {
  const services = () => new LocalServices({ dataDir }).running(), stop = async () => { await closeApp(dataDir); await quitServices(services(), () => true); };
  const open = await closeApp(dataDir);
  const show = build => mac ? openApp() : spawn(installation.electron(build), [join(installation.version(build), 'desktop/linux')], { cwd: homedir(), detached: true, stdio: 'ignore' }).unref();
  if (await quitServices(services(), () => true) === 'unconfirmed') {
    installation.pending = null;
    installation.status = { phase: 'failed', at: Date.now(), error: 'dispatch did not stop, so nothing was changed.' };
    return open ? show(installation.current) : null;
  }
  const start = async build => {
    const folder = installation.version(build);
    if (mac) placeApp(folder);
    const endpoint = await connectService({ directory: dataDir, resources: mac ? resourcesIn(folder) : join(folder, 'dist/linux'), node: installation.node(build), root: folder });
    if (await buildOf(endpoint) !== build) throw new Error('It did not answer.');
    if (!open) return;
    show(build);
    await until(() => appProcess(dataDir)?.build === build, windowMs, 'Its window did not open.');
  };
  await switchVersion(installation, { dataDir, start, stop });
}

async function main() {
  const { values, positionals: [action] } = parseArgs({ allowPositionals: true, options: { origin: { type: 'string' }, port: { type: 'string' }, 'data-dir': { type: 'string' } } });
  const installation = Installation.of(root), dataDir = resolve(values['data-dir'] ?? join(homedir(), '.dispatch-host'));
  if (!['host', 'app-switch'].includes(action)) return console.log(usage);
  if (!installation) throw new Error('This is a checkout. Start it with npm run host, and update it with Git.');
  if (action === 'app-switch') return switchApp(installation, dataDir);
  if (!values.origin) throw new Error(usage);
  process.exitCode = await new HostLauncher(installation, dataDir, ['--origin', values.origin, '--data-dir', dataDir, ...(values.port ? ['--port', values.port] : [])]).serve();
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
