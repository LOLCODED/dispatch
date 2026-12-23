import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { git } from '../src/local-tools.mjs';
import { computer, home, serverProcess } from './device-double.mjs';
import { canServeGit, gitHost } from './git-https-double.mjs';

const slow = { timeout: 60_000, skip: !canServeGit && 'git-http-backend is not installed' };
const source = (id, name) => `import { word } from './lib/word.mjs';\nexport default () => ({ id: '${id}', name: '${name} ' + word, description: 'Draws charts.', actions: { read: { label: 'Read charts', access: 'read', tools: { show: { description: 'Show.', inputSchema: { type: 'object' }, run: async () => word } } }, send: { label: 'Send charts', access: 'write', tools: { send: { description: 'Send.', inputSchema: { type: 'object' }, run: async () => ({}) } } } } });`;

// A plugin in a real repository on a code host, which can publish another version.
async function published(t, { files = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-plugins-')), host = await gitHost(dir), repo = join(dir, 'charts'), before = { HOME: process.env.HOME, GIT_SSL_CAINFO: process.env.GIT_SSL_CAINFO };
  Object.assign(process.env, { HOME: dir, GIT_SSL_CAINFO: host.cert });
  t.after(() => { host.close(); for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(repo, 'lib'), { recursive: true });
  await git(repo, ['init', '-b', 'main']);
  const commit = async changes => {
    for (const [name, text] of Object.entries(changes)) writeFileSync(join(repo, name), text);
    await git(repo, ['add', '.']); await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'Change']);
  };
  await commit({ 'package.json': '{}', 'index.mjs': source('charts', 'Charts'), 'lib/word.mjs': "export const word = 'one';", ...files });
  const address = host.serve('team/charts.git', repo);
  const release = async changes => { await commit(changes); await git(repo, ['push', join(dir, 'served', 'team/charts.git'), 'main']); };
  return { address, release };
}
const plugin = async device => (await device.call('/api/library')).body.items.find(item => item.kind === 'plugin');
const act = (device, action, more) => device.call('/api/library', { kind: 'plugin', action, ...more });

test('a plugin is installed from its address, updates without a restart, and a broken version leaves the old one running', slow, async t => {
  const { address, release } = await published(t), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop'), { live } = laptop;
  assert.match((await act(laptop, 'add', { address })).body.error, /Confirm/);
  assert.equal((await act(laptop, 'add', { address, allow: true })).status, 200);
  await laptop.until(async () => (await plugin(laptop))?.here, 'it is installed');
  const first = await plugin(laptop);
  assert.deepEqual([first.name, first.needs, first.does.map(({ access }) => access), live.connectors.global.charts], ['Charts one', null, ['read', 'write'], { enabled: true, actions: {} }]);

  await release({ 'lib/word.mjs': "export const word = 'two';" });
  const { newest } = laptop.http.devices.library.plugins; newest.known.clear();
  await laptop.until(async () => (await plugin(laptop)).needs?.kind === 'update', 'it sees the new version');
  await act(laptop, 'update', { id: first.id });
  await laptop.until(async () => (await plugin(laptop)).name === 'Charts two', 'the new version runs');

  await release({ 'index.mjs': 'export default () => ({ id: "other" });' });
  newest.known.clear();
  await act(laptop, 'update', { id: first.id });
  await laptop.until(async () => (await plugin(laptop)).job?.state === 'failed', 'it says so');
  assert.equal(live.registry.get('charts').name, 'Charts two');
  await act(laptop, 'remove', { id: first.id });
  assert.equal(live.registry.get('charts'), null);
});

test('a plugin goes to the server a computer manages, and is asked about before it runs here too', slow, async t => {
  const { address } = await published(t), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop');
  await laptop.join([home, 'run', 'manage']); await laptop.keep();
  await laptop.until(async () => (await laptop.call('/api/library')).body.home?.manages, 'it may manage the server');
  await act(laptop, 'add', { address, allow: true });
  await laptop.until(async () => (await plugin(laptop))?.on.server, 'the server has it');
  const there = await plugin(laptop);
  assert.deepEqual([there.name, there.here, there.needs, laptop.live.registry.get('charts')], ['Charts one', false, null, null]);
  assert.match((await act(laptop, 'bring', { id: there.id })).body.error, /Confirm/);
  await act(laptop, 'bring', { id: there.id, allow: true });
  await laptop.until(async () => (await plugin(laptop)).here, 'it runs here as well');
  assert.match((await act(laptop, 'forget', { id: there.id })).body.error, /every device/);
});

test('a server a computer does not manage takes no plugin from it, so it stays on the computer', slow, async t => {
  const { address } = await published(t), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop');
  await laptop.join([home, 'run']); await laptop.keep();
  await laptop.until(async () => (await laptop.call('/api/library')).body.home?.open, 'connected');
  await act(laptop, 'add', { address, allow: true });
  await laptop.until(async () => (await plugin(laptop))?.here, 'it is installed here');
  const item = await plugin(laptop);
  assert.deepEqual([item.needs, (await act(laptop, 'send', { id: item.id })).status], [null, 403]);
  await assert.rejects(laptop.http.devices.sync.remote().call('repository', { action: 'plugin', remote: item.remote, place: {} }), /not been allowed/);
});

test('a plugin another profile added is not in this list, and one that needs packages says so', slow, async t => {
  const { address } = await published(t, { files: { 'package.json': '{"dependencies":{"left-pad":"1"}}' } }), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop'), folder = mkdtempSync(join(tmpdir(), 'dispatch-plugin-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'lib')); writeFileSync(join(folder, 'index.mjs'), source('work', 'Work')); writeFileSync(join(folder, 'lib/word.mjs'), "export const word = 'only';");
  await laptop.live.connectorPlugins.add(folder);
  assert.equal(await plugin(laptop), undefined);
  laptop.live.connectors.setGlobal('work', { enabled: true });
  assert.deepEqual([(await plugin(laptop)).name, (await plugin(laptop)).git], ['Work only', false]);
  laptop.live.connectors.setGlobal('work', { enabled: false });
  await act(laptop, 'add', { address, allow: true });
  await laptop.until(async () => (await plugin(laptop))?.job?.state === 'failed', 'it fails');
  const failed = await plugin(laptop);
  assert.match(failed.job.problem, /needs packages/);
  await act(laptop, 'forget', { id: failed.id });
  assert.equal(await plugin(laptop), undefined);
});

test('a repository that is no plugin is refused in plain words', slow, async t => {
  const { address } = await published(t, { files: { 'package.json': '{"dispatch":{"connector":"./gone.mjs"}}' } }), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop');
  await act(laptop, 'add', { address, allow: true });
  await laptop.until(async () => (await plugin(laptop))?.job?.state === 'failed', 'it fails');
  assert.equal((await plugin(laptop)).job.problem, 'This repository is not a dispatch plugin.');
});
