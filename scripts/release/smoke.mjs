import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createReadStream, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runningEndpoint } from '../../src/devices/local-services.mjs';
import { runProcess } from '../../src/process.mjs';
import { processAlive } from '../../src/process-identity.mjs';
import { emptyFolder, mac, packApp, packElectron, platform, run, signRelease, versions } from './package.mjs';

// Installs real packages from a feed of its own, moves a server and the app to a newer version, then offers one that cannot start.
const kinds = process.argv.slice(2).length ? process.argv.slice(2) : ['server', 'app'], work = mkdtempSync(join(tmpdir(), 'dispatch-release-')), feed = emptyFolder(join(work, 'feed')), limitMs = 150_000;
const { publicKey, privateKey } = generateKeyPairSync('ed25519'), secret = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const children = [], builds = { first: 101, next: 102, broken: 103 };
const headless = !mac && (!process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
if (kinds.includes('app') && headless) throw new Error('Run the app part under xvfb-run without WAYLAND_DISPLAY, so no window opens on your desktop.');

const web = createServer((req, res) => {
  const file = join(feed, basename(req.url));
  if (!existsSync(file)) return res.writeHead(404).end();
  createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(done => web.once('listening', done));
const began = Date.now(), lap = what => console.log(`${((Date.now() - began) / 1000).toFixed(1)} s: ${what}`);

function nodeAsset() {
  const file = 'node.tar.gz', stage = join(work, 'node-stage');
  mkdirSync(join(stage, 'node/bin'), { recursive: true });
  cpSync(process.execPath, join(stage, 'node/bin/node'));
  run('tar', [...(mac ? ['-czf'] : ['-I', 'gzip -1', '-cf']), join(feed, file), '-C', stage, 'node']);
  const bytes = readFileSync(join(feed, file));
  return { file, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, version: versions.node };
}

function stamp(broken) {
  return folder => {
    writeFileSync(join(folder, 'src/updates/release-key.mjs'), `export const releaseKey = '${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}';\nexport const releaseFeed = 'http://127.0.0.1:${web.address().port}';\n`);
    if (broken) writeFileSync(join(folder, 'src/server.mjs'), 'throw new Error("This version cannot start.");\nexport const startServer = null;\n');
  };
}
const runtime = { node: nodeAsset(), ...(kinds.includes('app') && !mac && { electron: packElectron(feed) }) };
const apps = Object.fromEntries(Object.entries(builds).map(([name, build]) => [name, packApp(feed, build, { change: stamp(name === 'broken') })]));
lap('packages built');
const offer = name => signRelease(feed, { build: builds[name], version: '2.0.0', channel: 'preview', commit: 'c'.repeat(40), date: new Date().toISOString(), platforms: { [platform]: { app: apps[name], ...runtime } }, news: [{ build: builds[name], title: `Change ${builds[name]}` }] }, secret);

let died = null;
async function until(read, what, ms = 45_000) {
  for (const end = Date.now() + ms; Date.now() < end && !died; await delay(150)) { const value = await Promise.resolve().then(read).catch(() => null); if (value) return value; }
  throw new Error(died ?? `Timed out waiting for ${what}.`);
}
async function call(dataDir, path, data, asDevice = false) {
  const { port, token } = runningEndpoint(dataDir), response = await fetch(`http://127.0.0.1:${port}${path}`, { method: data ? 'POST' : 'GET', headers: { authorization: asDevice ? `Bearer ${token}` : `Basic ${Buffer.from(`desktop:${token}`).toString('base64')}`, 'content-type': 'application/json' }, ...(data && { body: JSON.stringify(data) }) });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}
const buildOf = async dataDir => (await call(dataDir, '/api/host/version', {}, true)).build;
const update = async dataDir => (await call(dataDir, '/api/devices')).self.update;

const env = home => ({ ...process.env, HOME: home, XDG_DATA_HOME: join(home, 'share'), DISPATCH_DESKTOP_DATA: join(home, 'data'), DISPATCH_APP_INSTALL: join(home, 'dispatch'), DISPATCH_APPLICATIONS: join(home, 'Applications') });
// Not in one blocking step, because the installer downloads from this process.
async function install(home, args) {
  const app = emptyFolder(join(home, 'unpacked'));
  run('tar', ['-xzf', join(feed, apps.first.file), '-C', app, '--strip-components=1']);
  const { exitCode, output } = await runProcess(process.execPath, [join(app, 'bin/setup.mjs'), ...args], { cwd: home, env: env(home) });
  assert.equal(exitCode, 0, output);
  rmSync(app, { recursive: true });
  return output;
}
function start(home, command, args) {
  const child = spawn(command, args, { env: env(home), stdio: 'inherit', cwd: home });
  children.push(child.pid);
  child.once('exit', code => { if (code) died = `${basename(command)} left with ${code}.`; });
  return child;
}

// Says how long each phase took, so a slow one is seen here before anyone waits for it.
function watch(base) {
  let last = null, since = Date.now();
  const timer = setInterval(() => {
    let phase; try { const status = JSON.parse(readFileSync(join(base, 'status.json'), 'utf8')); phase = [status.phase, status.step, status.to].filter(Boolean).join(' '); } catch { return; }
    if (phase === last) return;
    console.log(`  ${((Date.now() - since) / 1000).toFixed(1)} s until ${phase}`); last = phase; since = Date.now();
  }, 50);
  return () => clearInterval(timer);
}

async function moves(home, dataDir, isOpen = async () => true) {
  const base = join(home, 'dispatch'), unwatch = watch(base);
  await until(async () => await buildOf(dataDir) === builds.first && await isOpen(builds.first), 'the first version');
  await call(dataDir, '/api/settings', { key: 'devices.name', value: 'Shed' });
  offer('next');
  await call(dataDir, '/api/devices/update', { action: 'start', self: true });
  await until(async () => await buildOf(dataDir) === builds.next && (await update(dataDir)).phase === 'done' && await isOpen(builds.next), 'the next version');
  assert.equal((await call(dataDir, '/api/devices')).self.name, 'Shed', 'its data came along');
  offer('broken');
  await call(dataDir, '/api/devices/update', { action: 'start', self: true });
  await until(async () => (await update(dataDir)).phase === 'failed' && await buildOf(dataDir) === builds.next && await isOpen(builds.next), 'the way back');
  assert.equal((await call(dataDir, '/api/devices')).self.name, 'Shed', 'its data is back');
  assert.equal(readlinkSync(join(base, 'current')), `versions/${builds.next}`);
  assert.equal(existsSync(join(base, 'pending.json')), false);
  unwatch();
}

async function server() {
  const home = emptyFolder(join(work, 'server')), dataDir = join(home, 'data');
  offer('first');
  await install(home, ['--server', '--dir', join(home, 'dispatch')]);
  const current = join(home, 'dispatch/current'), launcher = start(home, join(current, 'node'), [join(current, 'bin/launch.mjs'), 'host', '--origin', 'https://shed.example.test', '--port', '0', '--data-dir', dataDir]);
  lap('server installed');
  await moves(home, dataDir);
  const { pid } = runningEndpoint(dataDir), left = new Promise(done => launcher.once('exit', done));
  launcher.kill('SIGTERM');
  await left;
  assert.equal(processAlive(pid), false, 'stopping the launcher stops the server');
}

async function app() {
  const home = emptyFolder(join(work, 'app')), dataDir = join(home, 'data'), current = join(home, 'dispatch/current');
  offer('first');
  assert.match(await install(home, []), mac ? /Opening dispatch/ : /dispatch is open/);
  const entry = join(home, 'share/applications/dispatch-desktop.desktop'), placed = mac ? join(home, 'Applications/Dispatch.app') : entry;
  if (!mac) assert.match(readFileSync(entry, 'utf8'), /dispatch\/current\/electron/);
  const opened = () => JSON.parse(readFileSync(join(dataDir, 'app.json'), 'utf8'));
  await moves(home, dataDir, async build => { const { pid, build: open } = opened(); return processAlive(pid) && open === build; });
  const left = [opened().pid, runningEndpoint(dataDir).pid];
  children.push(...left);
  const { exitCode, output } = await runProcess(join(current, 'node'), [join(current, 'bin/setup.mjs'), '--uninstall', '--yes'], { cwd: home, env: env(home) });
  assert.equal(exitCode, 0, output);
  assert.deepEqual([...left.map(processAlive), existsSync(join(home, 'dispatch')), existsSync(placed), existsSync(join(dataDir, 'workspace.sqlite'))], [false, false, false, false, true], output);
}

const deadline = delay(limitMs, null, { ref: false }).then(() => { throw new Error(`Not finished in ${limitMs / 1000} s.`); });
try {
  for (const [name, part] of Object.entries({ server, app })) if (kinds.includes(name)) { await Promise.race([part(), deadline]); lap(`${name} updated, and went back from a version that cannot start`); }
} catch (error) {
  console.error(error);
  for (const log of ['server/dispatch/status.json', 'app/dispatch/status.json', 'app/data/service.log']) if (existsSync(join(work, log))) console.error(log, readFileSync(join(work, log), 'utf8').slice(-3000));
  process.exitCode = 1;
} finally {
  web.close(); web.closeAllConnections();
  for (const pid of children) if (processAlive(pid)) process.kill(pid, 'SIGKILL');
  for (const dataDir of ['server/data', 'app/data']) { const left = runningEndpoint(join(work, dataDir)); if (left) process.kill(left.pid, 'SIGKILL'); }
  await delay(500);
  rmSync(work, { recursive: true, force: true });
}
process.exit();
