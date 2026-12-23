import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { qrText, providerTable } from '../bin/host-setup.mjs';
import { DeviceDetails } from '../src/devices/details.mjs';
import { appProfiles } from '../src/devices/app-profiles.mjs';
import { removalReport } from '../src/devices/removal.mjs';
import { Servers } from '../src/devices/servers.mjs';
import { installableProviders, installerFor, providerStates, withUserPrograms } from '../src/provider-setup.mjs';
import { qrCode } from '../src/qr.mjs';
import { DatabaseSync } from 'node:sqlite';

const primary = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002', shed = 'https://shed.example.test';
function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'device-setup-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const entry = (name, origin, n) => ({ id: `00000000-0000-4000-8000-00000000001${n}`, name, origin });
const list = (root, profiles) => writeFileSync(join(root, 'profiles.json'), JSON.stringify({ current: primary, profiles }));
function servers(t, dataDir, config = null) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const made = new Servers({ engine: { dataDir, store: { db } }, sync: { config }, send: async () => { throw new Error('offline'); } });
  t.after(() => made.stop());
  return made;
}

test('the app’s list is read as profiles and, apart from them, servers opened before', t => {
  const root = folder(t), work = join(root, 'Profiles', second);
  assert.deepEqual(appProfiles(root), { profiles: [], screens: [] });
  mkdirSync(work, { recursive: true });
  list(root, [{ id: primary, name: 'This PC', hidden: true }, { id: second, name: 'Work' }, entry('Shed', `${shed}/`, 1)]);
  writeFileSync(join(work, 'sync.json'), JSON.stringify({ origin: shed, token: 'private' }));
  writeFileSync(join(root, 'servers.json'), JSON.stringify([{ origin: shed, server: 'Shed' }]));
  assert.deepEqual(appProfiles(work), { profiles: [{ id: second, name: 'Work', current: true, stored: shed, place: 'On Shed' }], screens: [{ name: 'Shed', origin: shed }] });
});

test('a server opened as a profile becomes a device only when it stores this profile, and the old list is not touched', t => {
  const root = folder(t), config = { origin: shed, token: 'secret', deviceId: 'd1', name: 'Laptop' };
  list(root, [{ id: primary, name: 'This PC' }, entry('Shed', shed, 1), entry('Barn', 'https://barn.example.test', 2)]);
  const before = readFileSync(join(root, 'profiles.json'), 'utf8'), made = servers(t, root, config);
  made.adopt();
  assert.deepEqual(made.list().map(({ origin, token, id }) => ({ origin, token, id })), [{ origin: shed, token: 'secret', id: 'd1' }]);
  assert.deepEqual(made.screens(), [{ name: 'Barn', origin: 'https://barn.example.test' }]);
  assert.equal(readFileSync(join(root, 'profiles.json'), 'utf8'), before);
  const unshared = servers(t, folder(t));
  unshared.adopt();
  assert.deepEqual(unshared.list(), []);
});

test('a server removed here does not come back by itself, and can be added again', async t => {
  const root = folder(t), config = { origin: shed, token: 'secret', deviceId: 'd1', name: 'Laptop' };
  list(root, [{ id: primary, name: 'This PC' }, entry('Shed', shed, 1), entry('Barn', 'https://barn.example.test', 2)]);
  const made = servers(t, root, config);
  made.adopt();
  made.remote = () => ({ call: async () => { throw Object.assign(new Error('offline'), { status: 503 }); } });
  assert.deepEqual(await made.forget(shed), { left: false });
  made.adopt();
  assert.deepEqual(await made.forget('https://barn.example.test'), { left: true });
  assert.deepEqual([made.list(), made.screens()], [[], []]);
  await assert.rejects(made.forget('https://other.example.test'), /Choose one of your servers/);
  made.add({ origin: shed, token: 'new', id: 'd2', name: 'Laptop' });
  assert.equal(made.find(shed).token, 'new');
  assert.equal(made.removed().length, 1);
});

test('before a profile is deleted, uncommitted and unpushed work in its worktrees is listed', async t => {
  const root = folder(t), workspaceRoot = join(root, 'live-workspaces'), git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.test', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.test' } });
  const repository = join(root, 'repository'), remote = join(root, 'remote.git'), dirty = join(workspaceRoot, 'dirty'), clean = join(workspaceRoot, 'clean');
  mkdirSync(repository); mkdirSync(workspaceRoot);
  git(root, 'init', '-q', '--bare', remote); git(repository, 'init', '-q', '-b', 'main'); git(repository, 'commit', '-q', '--allow-empty', '-m', 'one'); git(repository, 'remote', 'add', 'origin', remote); git(repository, 'push', '-q', 'origin', 'main');
  git(repository, 'worktree', 'add', '-q', '-b', 'fix', dirty); git(repository, 'worktree', 'add', '-q', '-b', 'other', clean);
  git(dirty, 'commit', '-q', '--allow-empty', '-m', 'two'); writeFileSync(join(dirty, 'note.txt'), 'not saved');
  const run = (id, fields) => ({ id, mode: 'live', title: id, status: 'ready', project: { name: 'orders' }, ...fields });
  const runs = [run('a', { workspace: dirty, branch: 'fix' }), run('b', { workspace: clean, branch: 'other' }), run('c', { workspace: repository }), run('d', { previousRunId: 'a', status: 'implementing', title: 'Still going' })];
  const report = await removalReport({ engine: { runs, store: { state: { workflows: [{}] } } }, live: { workspaceRoot, widgets: { items: [{}, {}] }, settingsRegistry: { get: () => [{}] } }, terminals: { list: () => [{ status: 'running', name: 'Shell' }, { status: 'exited', name: 'Old' }] }, sync: { config: null }, servers: { chats: () => [{ mine: true, state: 'sent', title: 'Away', device: 'Shed' }] } });
  assert.deepEqual(report, { chats: 3, projects: 1, widgets: 2, workflows: 1, running: ['Still going', 'Away (on Shed)'], terminals: ['Shell'], stored: null, unsaved: [{ path: dirty, repository: 'orders', branch: 'fix', files: 1, commits: 1 }] });
});

test('installers are fixed, visible and never run as root', async () => {
  for (const id of installableProviders) { const { command, guide } = installerFor(id, 'linux'); assert.match(guide, /^https:/); assert.doesNotMatch(command, /sudo/); assert.match(command, /https:\/\/|npm install/); }
  assert.equal(installerFor('claude', 'win32').command, null);
  assert.throws(() => installerFor('constructor'), /Choose a provider/);
  assert.equal(withUserPrograms('/usr/bin:/home/a/.local/bin', '/home/a'), '/usr/bin:/home/a/.local/bin:/home/a/.opencode/bin');
  const states = await providerStates({ profiles: { list: async () => ({ claude: { state: 'ready' } }) } });
  assert.deepEqual(states.map(({ id, state }) => [id, state]).find(([id]) => id === 'claude'), ['claude', 'ready']);
  assert.ok(states.filter(({ id }) => id !== 'claude').every(({ state }) => state === 'missing'));
  assert.match(providerTable(states), /claude +Claude.*signed in/);
});

test('a one-time link fits a QR code, and an oversized one is refused', () => {
  const grid = qrCode(`${shed}/pair#code=${'a'.repeat(43)}`), side = grid.length;
  assert.ok(grid.every(row => row.length === side && row.every(cell => typeof cell === 'boolean')));
  for (const [x, y] of [[0, 0], [side - 7, 0], [0, side - 7]]) assert.equal(grid.slice(y, y + 7).map(row => row.slice(x, x + 7).map(Number).join('')).join(), '1111111,1000001,1011101,1011101,1011101,1000001,1111111');
  assert.equal(qrText('x').split('\n').length, 13);
  assert.throws(() => qrCode('a'.repeat(300)), /too long/);
});

test('a device lists the models of an agent that was just signed in', async () => {
  const models = [], live = { providers: { enabledIds: () => ['claude'], adapter: () => ({ capabilities: async () => ({ available: true, authenticated: true }) }) }, settingsRegistry: { get: () => 'personal' }, projects: [],
    get modelCatalog() { return { models, allModels: models }; }, refreshed: 0, async refreshModels() { this.refreshed++; models.push({ provider: 'claude', model: 'haiku', displayName: 'Haiku' }); } };
  const details = new DeviceDetails(live, null);
  assert.deepEqual((await details.read()).models.map(({ model }) => model), ['haiku']);
  details.checkedAt = 0;
  await details.read();
  assert.equal(live.refreshed, 1);
});
