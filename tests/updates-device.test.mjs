import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { downloadRelease } from '../src/updates/download.mjs';
import { DeviceUpdates } from '../src/updates/device-updates.mjs';
import { UpdatesEverywhere } from '../src/updates/everywhere.mjs';
import { Installation } from '../src/updates/installation.mjs';
import { bundleIn, placeApp, placedApp } from '../src/updates/mac-app.mjs';
import { assetsFor, latestRelease, newsSince, platformKey } from '../src/updates/releases.mjs';
import { switchVersion } from '../src/updates/switch.mjs';
import { InputError } from '../src/engine.mjs';
import { computer, origin, serverProcess } from './device-double.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519'), key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), feed = 'https://feed.example.test';
const folder = t => { const path = mkdtempSync(join(tmpdir(), 'dispatch-updates-')); t.after(() => rmSync(path, { recursive: true, force: true })); return path; };

function archive(root, name, files) {
  const stage = join(root, `${name}-files`, 'top');
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(stage, path, '..'), { recursive: true }); writeFileSync(join(stage, path), text); }
  execFileSync('tar', ['-czf', join(root, name), '-C', join(root, `${name}-files`), 'top']);
  const bytes = readFileSync(join(root, name));
  return { asset: { file: name, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }, bytes };
}

// A feed as GitHub would serve it, with one release on it.
function release(root, build, change = {}) {
  const app = archive(root, `app-${build}.tar.gz`, { 'package.json': '{}', 'version.txt': String(build) }), node = archive(root, 'node.tar.gz', { 'bin/node': 'node' });
  const manifest = { build, version: '2.0.0', channel: 'preview', news: [{ build, title: `Change ${build}` }, { build: 1, title: 'Old' }], platforms: { [platformKey()]: { app: app.asset, node: { ...node.asset, version: '24.0.0' } } }, ...change };
  const bytes = Buffer.from(JSON.stringify(manifest)), signed = { manifest: bytes.toString('base64'), signature: sign(null, bytes, privateKey).toString('base64') };
  const files = { 'release.json': JSON.stringify(signed), [`app-${build}.tar.gz`]: app.bytes, 'node.tar.gz': node.bytes }, asked = [];
  const send = async url => { const name = url.split('/').at(-1); asked.push(name); return files[name] ? new Response(files[name]) : new Response('', { status: 404 }); };
  return { files, asked, send, signed };
}
const latest = ({ send }) => latestRelease('preview', { send, feed, key });

async function installed(t, build = 1) {
  const root = folder(t), base = join(root, 'dispatch'), installation = new Installation(base), offered = release(root, build);
  mkdirSync(base);
  writeFileSync(join(base, 'install.json'), '{"kind":"host"}');
  await downloadRelease(installation, await latest(offered), { send: offered.send });
  installation.use(build);
  return { root, installation };
}

test('only a release signed by dispatch is read, and only on its own channel', async t => {
  const offered = release(folder(t), 7);
  assert.equal((await latest(offered)).build, 7);
  const altered = JSON.parse(Buffer.from(offered.signed.manifest, 'base64')); altered.build = 8;
  offered.files['release.json'] = JSON.stringify({ ...offered.signed, manifest: Buffer.from(JSON.stringify(altered)).toString('base64') });
  await assert.rejects(latest(offered), /not signed by dispatch/);
  await assert.rejects(latestRelease('stable', { ...release(folder(t), 7), feed, key }), /could not be read/);
  assert.equal(await latestRelease('stable', { send: async () => new Response('', { status: 404 }), feed, key }), null);
});

test('what is new leaves out what this device already has', () => {
  assert.deepEqual(newsSince({ news: [{ build: 5, title: 'Five' }, { build: 3, title: 'Three' }] }, 3), ['Five']);
});

test('a Mac needs no Electron, and its app stays in one place without replacing another app', t => {
  const asset = { file: 'x', sha256: 'a'.repeat(64), size: 1 }, manifest = { platforms: { 'darwin-arm64': { app: asset, node: asset }, 'linux-x64': { app: asset, node: asset } } };
  assert.deepEqual(Object.keys(assetsFor(manifest, { kind: 'app', platform: 'darwin-arm64' })), ['app', 'node']);
  assert.throws(() => assetsFor(manifest, { kind: 'app', platform: 'linux-x64' }), /could not be read/);
  const root = folder(t), version = (name, id = 'com.lolcoded.dispatch.v2') => { const at = join(bundleIn(join(root, name)), 'Contents'); mkdirSync(at, { recursive: true }); writeFileSync(join(at, 'Info.plist'), `<key>CFBundleIdentifier</key>\n<string>${id}</string>`); writeFileSync(join(at, name), ''); return join(root, name); };
  process.env.DISPATCH_APPLICATIONS = join(root, 'Applications'); t.after(() => { delete process.env.DISPATCH_APPLICATIONS; });
  for (const name of ['one', 'two']) { placeApp(version(name)); assert.deepEqual(readdirSync(join(placedApp(), 'Contents')), ['Info.plist', name]); }
  assert.deepEqual(readdirSync(join(root, 'Applications')), ['Dispatch.app']);
  writeFileSync(join(placedApp(), 'Contents/Info.plist'), '<key>CFBundleIdentifier</key><string>com.example.other</string>');
  assert.throws(() => placeApp(version('three')), /another app/); assert.equal(existsSync(join(placedApp(), 'Contents/two')), true);
});

test('a damaged download is thrown away and leaves the version in use alone', async t => {
  const { root, installation } = await installed(t), offered = release(root, 2), next = await latest(offered);
  offered.files['app-2.tar.gz'] = Buffer.from(offered.files['app-2.tar.gz']).fill(0, 20, 30);
  await assert.rejects(downloadRelease(installation, next, { send: offered.send }), /damaged/);
  assert.equal(installation.current, 1);
  assert.deepEqual(readdirSync(installation.path('versions')), ['1']);
});

test('Node is downloaded once and shared by later versions', async t => {
  const { root, installation } = await installed(t), offered = release(root, 2);
  let percent = 0;
  await downloadRelease(installation, await latest(offered), { send: offered.send, onProgress: value => { percent = value; } });
  assert.deepEqual(offered.asked, ['release.json', 'app-2.tar.gz']);
  assert.equal(percent, 99);
  assert.equal(readFileSync(join(installation.version(2), 'node'), 'utf8'), 'node');
});

async function ready(t) {
  const { root, installation } = await installed(t), offered = release(root, 2), dataDir = join(root, 'data');
  await downloadRelease(installation, await latest(offered), { send: offered.send });
  mkdirSync(join(dataDir, 'Profiles/work'), { recursive: true });
  for (const path of ['workspace.sqlite', 'servers.json', 'Profiles/work/workspace.sqlite']) writeFileSync(join(dataDir, path), 'old');
  installation.pending = { from: 1, to: 2 };
  return { installation, dataDir };
}

test('a version that starts is kept, with the one before it', async t => {
  const { installation, dataDir } = await ready(t);
  assert.equal(await switchVersion(installation, { dataDir, start: async () => {}, stop: async () => {} }), 2);
  assert.deepEqual([installation.current, installation.status.phase, installation.pending], [2, 'done', null]);
  assert.deepEqual(readdirSync(installation.path('versions')).sort(), ['1', '2']);
});

test('a version that does not start gives way to the old one and its data', async t => {
  const { installation, dataDir } = await ready(t), started = [];
  const start = async build => {
    started.push(build);
    if (build === 1) return;
    writeFileSync(join(dataDir, 'Profiles/work/workspace.sqlite'), 'new'); writeFileSync(join(dataDir, 'workspace.sqlite-wal'), 'new');
    throw new Error('It did not answer.');
  };
  assert.equal(await switchVersion(installation, { dataDir, start, stop: async () => {} }), 1);
  assert.deepEqual(started, [2, 1]);
  assert.deepEqual([installation.current, installation.status.phase], [1, 'failed']);
  assert.equal(readFileSync(join(dataDir, 'Profiles/work/workspace.sqlite'), 'utf8'), 'old');
  assert.equal(existsSync(join(dataDir, 'workspace.sqlite-wal')), false);
});

test('a switch cut off half way goes on without backing up what the new version wrote', async t => {
  const { installation, dataDir } = await ready(t), options = { dataDir, stop: async () => {} };
  await switchVersion(installation, { ...options, interrupted: () => true, start: async () => { writeFileSync(join(dataDir, 'servers.json'), 'half'); throw new Error('stopped'); } });
  assert.equal(installation.pending.to, 2);
  await switchVersion(installation, { ...options, start: async build => { if (build === 2) throw new Error('broken'); } });
  assert.equal(readFileSync(join(dataDir, 'servers.json'), 'utf8'), 'old');
});

function device(installation, offered, options = {}) {
  const data = {}, left = [];
  const updates = new DeviceUpdates({ installation, device: { name: 'Shed', root: '/nowhere', data, update: change => Object.assign(data, change) }, activity: async () => ({ chats: 0, terminals: 0, working: false }), quit: () => left.push('quit'), send: offered.send, key, feed, delay: async () => {}, ...options });
  return { updates, left };
}

test('an update waits for running chats, unless it is told not to', async t => {
  process.env.DISPATCH_LAUNCHER = '1';
  t.after(() => { delete process.env.DISPATCH_LAUNCHER; process.exitCode = 0; });
  const { root, installation } = await installed(t);
  let go, waits = 0;
  const { updates, left } = device(installation, release(root, 2), { activity: async () => ({ chats: 1, terminals: 2, working: true }), delay: () => { waits += 1; return new Promise(done => { go = done; }); } });
  await updates.start();
  while (!waits) await new Promise(setImmediate);
  const { phase, chats, terminals, newer } = updates.status();
  assert.deepEqual({ phase, chats, terminals, news: newer.news }, { phase: 'waiting', chats: 1, terminals: 2, news: ['Change 2'] });
  await updates.start({ now: true });
  const { work } = updates; go(); await work;
  assert.deepEqual(left, ['quit']);
  assert.deepEqual(installation.pending, { from: 1, to: 2 });
});

test('a version without a download for this kind of computer is not offered yet', async t => {
  const { root, installation } = await installed(t), { updates } = device(installation, release(root, 2, { platforms: { other: {} } }));
  await updates.check(); assert.equal(updates.status().newer, null);
});

test('pressing twice downloads once, and stopping chats is only meant for the update it was asked for', async t => {
  process.env.DISPATCH_LAUNCHER = '1';
  t.after(() => { delete process.env.DISPATCH_LAUNCHER; process.exitCode = 0; });
  const { root, installation } = await installed(t), offered = release(root, 1), { updates } = device(installation, offered, { activity: async () => ({ chats: 1, terminals: 0, working: true }), delay: (_, __, { signal }) => new Promise((done, fail) => signal.addEventListener('abort', () => fail(signal.reason))) });
  await updates.start({ now: true });
  const next = release(root, 2);
  Object.assign(offered.files, next.files); offered.asked.length = 0;
  await Promise.all([updates.start(), updates.start()]);
  while (updates.status().phase !== 'waiting') await new Promise(setImmediate);
  assert.equal(offered.asked.filter(name => name === 'app-2.tar.gz').length, 1);
  updates.cancel();
  while (updates.work) await new Promise(setImmediate);
  assert.equal(updates.status().phase, 'idle');
  assert.equal(installation.current, 1);
});

test('a checkout is never changed, and says so', async () => {
  const { updates } = device(null, {});
  assert.deepEqual(updates.status(), { managed: false });
  await assert.rejects(updates.start(), /checkout/);
});

test('several devices update side by side, this one goes last, and one failing stops nobody', async () => {
  const order = [], wanted = [], answers = { a: [{ phase: 'downloading', build: 1, to: 2 }, { phase: 'done', build: 2 }], b: [{ phase: 'downloading', build: 1, to: 2 }, { phase: 'failed', build: 1, problem: 'It did not start.' }] };
  const servers = { find: origin => origin, wantUpdate: (origin, update) => wanted.push([origin, update]), callUpdate: async origin => {
    order.push(origin);
    if (origin === 'off') throw Object.assign(new InputError('Off.', 502), { unreachable: true });
    return answers[origin].shift();
  } };
  const all = new UpdatesEverywhere({ servers, delay: async () => {}, updates: { channel: 'preview', start: async () => { order.push('self'); return { phase: 'waiting' }; } } });
  await all.start({ origins: ['a', 'b', 'off'], self: true });
  assert.deepEqual(all.status().map(({ origin, state, problem }) => [origin, state, problem ?? null]), [['a', 'done', null], ['b', 'failed', 'It did not start.'], ['off', 'later', null], [null, 'working', null]]);
  assert.equal(order.at(-1), 'self');
  assert.deepEqual(wanted, [['off', { channel: 'preview' }]]);
});

test('only a device that manages another may update it', async t => {
  const server = await serverProcess(t, { repository: false }), manager = await computer(t, server, 'Laptop'), guest = await computer(t, server, 'Tablet');
  await manager.join(['run', 'manage']); await guest.join(['run']);
  const ask = (pc, action) => pc.http.devices.servers.callUpdate(origin, { action });
  assert.deepEqual(await ask(manager, 'status'), { managed: false });
  await assert.rejects(ask(manager, 'start'), /checkout/);
  await assert.rejects(ask(guest, 'status'), /not been allowed/);
});

test('an update asked for while a device was off reaches it later, even when both run different versions', async t => {
  const server = await serverProcess(t, { repository: false }), pc = await computer(t, server, 'Laptop'), { servers } = pc.http.devices;
  await pc.join(['run', 'manage']);
  await pc.until(async () => (await pc.devices()).servers[0]?.online, 'connected');
  const { send } = servers, sent = [];
  servers.send = async (url, options) => {
    if (url.endsWith('/update')) sent.push(JSON.parse(options.body));
    const answer = await send(url, options);
    return url.endsWith('/hello') ? { ...answer, json: async () => ({ ...await answer.json(), version: 1, update: { managed: true, build: 1, name: 'Preview 1', phase: 'idle' } }) } : answer;
  };
  servers.wantUpdate(origin, { channel: 'preview' });
  const there = await pc.until(async () => { const [device] = (await pc.devices()).servers; return device.behind && !device.updateLater && device; }, 'told to update');
  assert.deepEqual(sent, [{ action: 'start', channel: 'preview' }]);
  assert.equal(there.update.name, 'Preview 1');
});
