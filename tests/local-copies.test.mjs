import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalCopies } from '../src/devices/local-copies.mjs';
import { cloneProgress, cloneRepository, gitProblem } from '../src/devices/repositories.mjs';
import { git } from '../src/local-tools.mjs';
import { RepositoryRemotes } from '../src/sync/collect.mjs';
import { canServeGit, gitHost } from './git-https-double.mjs';
import { liveFixture, temporaryRepository } from './live-double.mjs';

const remote = 'example.com/team/billing', place = { host: 'example.com:8443', path: 'Team/Billing', ssh: false };
const until = async check => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('timed out'); };

async function copies(t, { clone, known = place } = {}) {
  const { live } = await liveFixture(t), remotes = new RepositoryRemotes(), turns = [{ repositories: [{ name: 'billing', remote, place: known }] }];
  const localRepositories = async () => [{ name: 'billing', remote, place: known, path: live.projects.find(project => project.name === 'billing')?.repositoryPath ?? null }];
  return { live, copies: new LocalCopies({ live, clone, sync: { remotes, thread: () => ({ turns }), localRepositories } }) };
}
async function checkout(t, origin) {
  const { dir, repo } = await temporaryRepository();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (origin) await git(repo, ['remote', 'add', 'origin', origin]);
  return repo;
}

test('one click clones a repository from its exact address and adds it with no commands', async t => {
  const repo = await checkout(t, `https://${remote}.git`), seen = [];
  const { live, copies: local } = await copies(t, { clone: async (from, { onProgress }) => { seen.push(from); onProgress({ step: 'Downloading', percent: 42 }); await new Promise(resolve => setTimeout(resolve, 30)); return repo; } });
  const started = await local.add({ chat: 'c', remote, action: 'clone' });
  assert.equal(started.state, 'cloning');
  assert.deepEqual([local.list()[0].step, local.list()[0].percent], ['Downloading', 42]);
  await assert.rejects(local.add({ chat: 'c', remote, action: 'clone' }), /already being cloned/);
  await until(() => local.list()[0].state === 'done');
  const project = live.projects.find(item => item.id === local.list()[0].project);
  assert.deepEqual([seen, project.name, project.validation, project.setup], [[place], 'billing', [], []]);
  await assert.rejects(local.add({ chat: 'c', remote, action: 'clone' }), /already on this computer/);
  assert.deepEqual([await local.add({ remote, action: 'forget' }), local.list()], [{ forgotten: true }, []]);
});

test('a refused clone keeps what Git said and can be tried again', async t => {
  let allowed = false;
  const repo = await checkout(t), { copies: local } = await copies(t, { known: null, clone: async from => { assert.equal(from.host, 'example.com'); if (!allowed) throw Object.assign(new Error('Git said: Permission denied (publickey).'), { status: 409 }); return repo; } });
  await local.add({ chat: 'c', remote, action: 'clone' });
  await until(() => local.list()[0].state === 'failed');
  assert.match(local.list()[0].problem, /Permission denied/);
  allowed = true;
  await local.add({ chat: 'c', remote, action: 'clone' });
  await until(() => local.list()[0].state === 'done');
});

test('a folder that is already here is taken only when it is that repository', async t => {
  const { live, copies: local } = await copies(t);
  await assert.rejects(local.add({ chat: 'c', remote, action: 'use', path: await checkout(t, 'https://example.com/team/other.git') }), /example\.com\/team\/other, not/);
  await assert.rejects(local.add({ chat: 'c', remote, action: 'use', path: await checkout(t) }), /has no Git address/);
  await assert.rejects(local.add({ chat: 'c', remote: 'example.com/else', action: 'clone' }), /Choose a repository of this chat/);
  const repo = await checkout(t, `git@example.com:team/billing.git`), added = await local.add({ chat: 'c', remote, action: 'use', path: repo });
  assert.equal(live.projects.find(item => item.id === added.project).repositoryPath, repo);
});

test('a clone gets its name only when it is whole, and the reason is the line that explains it', async t => {
  const root = mkdtempSync(join(tmpdir(), 'dispatch-clones-')), steps = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ssh = 'Cloning into \'x\'...\ngit@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.';
  const refused = async (command, args) => { mkdirSync(args.at(-1)); writeFileSync(join(args.at(-1), 'half'), ''); return { exitCode: 128, output: ssh }; };
  await assert.rejects(cloneRepository(place, { root, execute: refused }), /Git said: git@example\.com: Permission denied/);
  assert.deepEqual(readdirSync(root), []);
  const whole = async (command, args, { onStderr }) => { onStderr(Buffer.from('Receiving objects:  12% (1/8)\rReceiving objects:  50% (4/8)\r')); mkdirSync(args.at(-1)); assert.match(args.at(-1), /\.cloning-/); return { exitCode: 0, output: '' }; };
  assert.equal(await cloneRepository(place, { root, execute: whole, onProgress: step => steps.push(step) }), join(root, 'Billing'));
  assert.deepEqual([readdirSync(root), steps], [['Billing'], [{ step: 'Downloading', percent: 50 }]]);
  assert.equal(cloneProgress('remote: hello'), null);
  assert.equal(gitProblem('fatal: could not read Username for \'https://example.com\': terminal prompts disabled'), 'fatal: could not read Username for \'https://example.com\': terminal prompts disabled');
});

test('a real clone over HTTPS arrives whole, is found again, and a wrong address leaves nothing', { skip: !canServeGit && 'git-http-backend is not installed' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-git-host-')), root = join(dir, 'copies'), host = await gitHost(dir), trusted = process.env.GIT_SSL_CAINFO, steps = [];
  process.env.GIT_SSL_CAINFO = host.cert;
  t.after(() => { host.close(); trusted === undefined ? delete process.env.GIT_SSL_CAINFO : process.env.GIT_SSL_CAINFO = trusted; rmSync(dir, { recursive: true, force: true }); });
  const source = await checkout(t), address = host.serve('team/billing.git', source), at = path => ({ host: host.host, path, ssh: false });
  const folder = await cloneRepository(at('team/billing.git'), { root, onProgress: step => steps.push(step) });
  assert.equal(folder, join(root, 'billing')); assert.equal(await git(folder, ['remote', 'get-url', 'origin']), address);
  assert.equal(await git(folder, ['rev-parse', 'HEAD']), await git(source, ['rev-parse', 'HEAD'])); assert.equal(await git(folder, ['status', '--porcelain']), '');
  assert.equal(steps.at(-1).percent, 100);
  assert.equal(await cloneRepository(at('team/billing'), { root }), folder);
  await assert.rejects(cloneRepository(at('team/missing.git'), { root }), /Git said: .*not found/i);
  mkdirSync(join(root, 'player')); writeFileSync(join(root, 'player', 'mine.txt'), 'mine'); host.serve('team/player.git', source);
  assert.equal(await cloneRepository(at('team/player.git'), { root }), join(root, 'player-2'));
  assert.deepEqual(readdirSync(root).sort(), ['billing', 'player', 'player-2']); assert.deepEqual(readdirSync(join(root, 'player')), ['mine.txt']);
});
