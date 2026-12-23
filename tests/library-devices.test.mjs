import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { git } from '../src/local-tools.mjs';
import { computer, home, serverProcess } from './device-double.mjs';
import { canServeGit, gitHost } from './git-https-double.mjs';

const slow = { timeout: 60_000, skip: !canServeGit && 'git-http-backend is not installed' };

// Clones land in the home folder, so the server gets one of its own.
async function hosted(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-library-')), host = await gitHost(dir), before = { HOME: process.env.HOME, GIT_SSL_CAINFO: process.env.GIT_SSL_CAINFO };
  Object.assign(process.env, { HOME: dir, GIT_SSL_CAINFO: host.cert });
  t.after(() => { host.close(); for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; rmSync(dir, { recursive: true, force: true }); });
  return { dir, host };
}

async function connected(t, access) {
  const { dir, host } = await hosted(t), server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop'), { repo } = laptop;
  await git(repo, ['remote', 'set-url', 'origin', host.serve('team/player.git', repo)]); await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  laptop.http.devices.sync.remotes.forget();
  await laptop.join(access); await laptop.keep();
  const library = async () => (await laptop.call('/api/library')).body, player = async () => (await library()).items[0];
  await laptop.until(async () => (await player()).needs?.kind === 'home', 'the server lacks it');
  return { dir, host, laptop, player, library };
}

test('a repository only a computer has is put on the server, which clones it and may run its checks at once', slow, async t => {
  const { dir, laptop, player } = await connected(t, [home, 'run', 'manage']), { id } = await player();
  assert.equal((await laptop.call('/api/library', { action: 'send', id })).status, 200);
  await laptop.until(async () => (await player()).on.server, 'the server has it');
  const item = await player();
  assert.deepEqual([item.needs, item.job, item.on.server.waiting, existsSync(join(dir, 'dispatch-repositories', 'player', 'value.txt'))], [null, null, false, true]);
});

test('a server a computer does not manage keeps the checks waiting for its owner', slow, async t => {
  const { laptop, player } = await connected(t, [home, 'run']), { id } = await player();
  await laptop.call('/api/library', { action: 'send', id });
  await laptop.until(async () => (await player()).on.server?.waiting, 'the server has it and asks');
});

test('a server that runs nothing for others takes no repository', slow, async t => {
  const { host } = await hosted(t), server = await serverProcess(t, { repository: false, runs: 'off' }), laptop = await computer(t, server, 'Laptop');
  await git(laptop.repo, ['remote', 'set-url', 'origin', host.serve('team/player.git', laptop.repo)]); await git(laptop.repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  await laptop.join([home]); await laptop.keep();
  await laptop.until(async () => (await laptop.shared()).state === 'connected', 'connected');
  const { body: { items: [item] } } = await laptop.call('/api/library'), refused = await laptop.call('/api/library', { action: 'send', id: item.id });
  assert.deepEqual([item.needs, refused.status], [null, 409]);
});

test('a new address goes straight to the server, shows while it is copied, and one that fails can be dropped', slow, async t => {
  const { dir, host, laptop, library } = await connected(t, [home, 'run']), address = host.serve('team/fresh.git', laptop.repo);
  const add = value => laptop.call('/api/library', { action: 'add', address: value }), named = async name => (await library()).items.find(item => item.name === name);
  assert.deepEqual([(await add('nonsense')).status, (await add(`https://${host.host}/team/player.git`)).status], [400, 409]);
  const { body: { items } } = await add(address);
  assert.equal(items.find(item => item.name === 'fresh').job.to, 'server');
  await laptop.until(async () => (await named('fresh'))?.on.server, 'it arrives');
  assert.deepEqual([existsSync(join(dir, 'dispatch-repositories', 'fresh', 'value.txt')), (await named('fresh')).project], [true, null]);
  await add(`https://${host.host}/team/missing.git`);
  await laptop.until(async () => (await named('missing'))?.job.state === 'failed', 'it fails');
  const dropped = await laptop.call('/api/library', { action: 'forget', id: (await named('missing')).id });
  assert.equal(dropped.body.items.some(item => item.name === 'missing'), false);
});
