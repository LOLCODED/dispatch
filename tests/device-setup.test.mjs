import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { qrText, providerTable } from '../bin/host-setup.mjs';
import { ConnectorRegistry } from '../src/connectors/registry.mjs';
import { ConnectorService } from '../src/connectors/service.mjs';
import { connectionStates, setupStep } from '../src/connectors/setup.mjs';
import { DeviceDetails } from '../src/devices/details.mjs';
import { appProfiles, switcherProfiles } from '../src/devices/app-profiles.mjs';
import { nearbyDevices, tailscaleStatus } from '../src/devices/network.mjs';
import { ThisDevice } from '../src/devices/this-device.mjs';
import { ProviderRegistry } from '../src/providers.mjs';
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
const noPlugins = { loadAll: async () => {} }, unsaved = () => ({ store: { state: {}, save() {} } });
function connections({ state = 'missing', device } = {}) {
  const probes = { count: 0, state }, setup = { tool: 'Forge CLI', guide: 'https://forge.example.test', folder: '~/.local/bin', install: { linux: 'get-forge' }, signIn: 'forge login' };
  const status = async () => { probes.count++; return { available: probes.state !== 'missing', authenticated: probes.state === 'ready' }; };
  const actions = { read: { label: 'Read', access: 'read', hooks: { 'delivery.checks': async () => [] } } };
  const service = new ConnectorService({ registry: new ConnectorRegistry([], { builtIn: [{ id: 'forge', name: 'Forge', status, setup, actions }, { id: 'plain', name: 'Plain', actions }] }), store: { state: {}, save() {} } });
  service.device = device;
  return { service, probes };
}
const list = (root, profiles) => writeFileSync(join(root, 'profiles.json'), JSON.stringify({ current: primary, profiles }));
function servers(t, dataDir, config = null) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const made = new Servers({ engine: { dataDir, store: { db } }, sync: { config, sharesWith: () => false }, send: async () => { throw new Error('offline'); } });
  t.after(() => made.stop());
  return made;
}

test('the list says where each profile is kept and what is in it, without starting any of them', t => {
  const root = folder(t), work = join(root, 'Profiles', second);
  assert.deepEqual(appProfiles(root).map(({ name, current, keptOn, detail }) => [name, current, keptOn, detail]), [['Personal', true, null, 'Nothing yet']]);
  mkdirSync(work, { recursive: true });
  list(root, [{ id: primary, name: 'Personal', hidden: true }, { id: second, name: 'Work' }, entry('Shed', `${shed}/`, 1)]);
  writeFileSync(join(work, 'sync.json'), JSON.stringify({ origin: shed, profile: primary }));
  writeFileSync(join(work, 'about.json'), JSON.stringify({ chats: 1, projects: 3, widgets: 2, workflows: 0 }));
  const [profile, ...rest] = appProfiles(work);
  assert.deepEqual(rest, []);
  assert.deepEqual(profile, { id: second, name: 'Work', current: true, keptOn: shed, remote: primary, detail: '1 chat · 3 projects', contents: '1 chat, 3 projects, and 2 widgets', empty: false });
});

test('the switcher groups profiles by device, and keeps a copy whose device is no longer connected', () => {
  const profiles = [{ id: 'a', name: 'Personal', keptOn: null }, { id: 'b', name: 'Home', keptOn: shed, remote: 'r1' }, { id: 'c', name: 'Old', keptOn: 'https://barn.example.test', remote: 'r9' }];
  const rows = switcherProfiles({ profiles, servers: [{ origin: shed, name: 'Shed', online: true, staysOn: true, profiles: [{ id: 'r1', name: 'Home' }, { id: 'r2', name: 'Side' }] }] });
  assert.deepEqual(rows.map(({ id, device, open = false }) => [id, device?.name, open]), [['a', undefined, false], ['b', 'Shed', true], [`${shed}#r2`, 'Shed', false], ['c', 'barn.example.test', true]]);
});

test('a device is connected once, and disconnecting waits for work that was not sent', async t => {
  const root = folder(t), made = servers(t, root, { origin: shed, profile: primary });
  made.sync.records = { pending: 1 };
  await made.add({ origin: shed, token: 'secret', id: 'd1', name: 'Laptop' }).catch(() => {});
  await assert.rejects(made.forget(shed), /have not reached/);
  made.sync.records.pending = 0;
  made.remote = () => ({ call: async () => { throw Object.assign(new Error('offline'), { status: 503 }); } });
  assert.deepEqual(await made.forget(shed), { left: false });
  assert.deepEqual(made.list(), []);
});

test('dispatch on the network is found by asking each online peer, and anything else is ignored', async () => {
  const peers = { a: { DNSName: 'shed.example.test.', Online: true }, b: { DNSName: 'printer.example.test.', Online: true }, c: { DNSName: 'off.example.test.', Online: false } }, asked = [];
  const send = async url => { asked.push(url); return url.includes('shed') ? { ok: true, json: async () => ({ id: 'x', name: 'Shed', staysOn: true }) } : { ok: true, json: async () => ({ hello: 1 }) }; };
  assert.deepEqual(await nearbyDevices({ Peer: peers }, { send }), [{ id: 'x', name: 'Shed', staysOn: true, origin: shed }]);
  assert.deepEqual(asked, [`${shed}/api/sync/whoami`, 'https://printer.example.test/api/sync/whoami']);
  assert.deepEqual(await nearbyDevices(null, { send }), []);
  assert.equal(await tailscaleStatus(async () => ({ exitCode: 1 })), null);
});

test('an agent turned on in one profile is on in the others, unless they chose otherwise', t => {
  const device = new ThisDevice(folder(t)), registry = state => Object.assign(new ProviderRegistry({ state, save() {} }, { codex: {}, claude: {} }), { device });
  const first = registry({}), second = registry({}), off = registry({ providerSettings: { claude: false } });
  assert.equal(second.isEnabled('claude'), false);
  first.setEnabled('claude', true);
  assert.deepEqual([second.isEnabled('claude'), off.isEnabled('claude')], [true, false]);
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
  const states = await providerStates({ profiles: { account: async () => null, list: async () => ({ claude: { state: 'ready' } }) } });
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
  const models = [], live = { engine: unsaved(), providers: { enabledIds: () => ['claude'], adapter: () => ({ capabilities: async () => ({ available: true, authenticated: true }) }) }, settingsRegistry: { get: () => 'personal' }, projects: [], connectors: connections().service, connectorPlugins: noPlugins,
    get modelCatalog() { return { models, allModels: models }; }, refreshed: 0, async refreshModels() { this.refreshed++; models.push({ provider: 'claude', model: 'haiku', displayName: 'Haiku' }); } };
  const details = new DeviceDetails(live, null);
  assert.deepEqual((await details.read()).models.map(({ model }) => model), ['haiku']);
  details.checkedAt = 0;
  await details.read();
  assert.equal(live.refreshed, 1);
});

test('a connection turned on in one profile is on in the others on this device, unless one of them turned it off', t => {
  const device = new ThisDevice(folder(t)), first = connections({ device }).service, other = connections({ device }).service;
  first.setGlobal('forge', { enabled: true });
  assert.equal(other.global.forge.enabled, true);
  other.setGlobal('forge', { actions: { read: false } });
  assert.deepEqual([other.global.forge.enabled, first.global.forge.actions], [true, {}]);
  other.setGlobal('forge', { enabled: false });
  assert.deepEqual([other.global.forge.enabled, first.global.forge.enabled], [false, true]);
});

test('setup says what a connection still needs, and runs only the steps its connector declares', async () => {
  const { service, probes } = connections(), states = async () => (await connectionStates(service, 'linux')).map(({ id, state, command }) => [id, state, command]);
  assert.deepEqual(await states(), [['forge', 'missing', 'get-forge']]);
  probes.state = 'login'; assert.equal((await states())[0][1], 'login');
  probes.state = 'ready'; assert.equal((await states())[0][1], 'connect');
  service.setGlobal('forge', { enabled: true }); assert.equal((await states())[0][1], 'ready');
  assert.deepEqual(setupStep(service, 'forge', 'install', 'linux'), { command: 'get-forge', name: 'Install Forge CLI' });
  assert.equal(setupStep(service, 'forge', 'login', 'linux').command, 'forge login');
  assert.throws(() => setupStep(service, 'forge', 'install', 'win32'), /by hand/);
  for (const [id, step] of [['plain', 'install'], ['forge', 'rm'], ['nope', 'login']]) assert.throws(() => setupStep(service, id, step, 'linux'), /Choose a/);
});

test('a device never checks a connection that is off, and looks again soon while one is being set up', async () => {
  const { service, probes } = connections(), live = { engine: unsaved(), connectors: service, connectorPlugins: noPlugins, setGlobalConnector: ({ id, enabled }) => service.setGlobal(id, { enabled }) }, details = new DeviceDetails(live, null);
  await details.refreshConnections();
  assert.deepEqual([details.connections.map(({ id, on, state }) => [id, on, state]), probes.count], [[['forge', false, 'off']], 0]);
  assert.equal((await details.setConnection({ id: 'forge', on: true })).state, 'missing');
  await details.refreshConnections(); assert.equal(probes.count, 1);
  probes.state = 'ready'; details.connectionsCheckedAt -= 21_000;
  await details.refreshConnections(); assert.deepEqual([details.connections[0].state, probes.count], ['ready', 2]);
  details.connectionsCheckedAt -= 21_000;
  await details.refreshConnections(); assert.equal(probes.count, 2);
  await assert.rejects(details.setConnection({ id: 'plain', on: true }), /update dispatch/);
  await assert.rejects(details.setConnection({ id: 'forge', on: 'yes' }), /on or off/);
});
