import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { LocalCopies } from '../src/devices/local-copies.mjs';
import { ThisDevice } from '../src/devices/this-device.mjs';
import { Library } from '../src/library/library.mjs';
import { commandsKey, recordId } from '../src/library/records.mjs';
import { git } from '../src/local-tools.mjs';
import { SyncService } from '../src/sync/service.mjs';
import { liveFixture, unitCheck } from './live-double.mjs';

const remote = 'example.com/team/player', address = `https://${remote}.git`, id = recordId(remote);
const commit = async (repo, name) => { writeFileSync(join(repo, name), name); await git(repo, ['add', '.']); await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', name]); };

// One device with this profile open. The server keeps it; any other one has a copy of it.
async function device(t, name, { keeps = false, origin = address, project } = {}) {
  const setup = await liveFixture(t, { desktop: true, project: { name: 'player', ...project } }), { live, engine, repo } = setup;
  if (origin) { await git(repo, ['remote', 'add', 'origin', origin]); await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']); }
  const thisDevice = new ThisDevice(engine.dataDir), sync = new SyncService({ engine, live, summaries: () => [], thisDevice });
  thisDevice.update({ name });
  if (keeps) sync.identity.keeping = true; else { sync.config = { origin: 'https://shed.example.test', profile: 'p', deviceId: name, name, settled: true }; sync.peers = { server: { name: 'Shed' }, me: { access: ['run', 'manage'] }, openOn: [] }; }
  sync.schedule = () => {};
  const copies = new LocalCopies({ live, sync, clone: async () => assert.fail('nothing should be cloned') }), library = new Library({ live, sync, copies });
  sync.library = library;
  const item = async () => (await library.view()).items.find(entry => entry.id === id);
  return { ...setup, name, sync, library, copies, item, level: () => sync.repositories.level(), current: () => live.projects.find(entry => entry.repositoryPath === repo) };
}
const exchange = (from, to) => { for (const { unsent, seq, ...record } of from.sync.records.all()) to.sync.records.put(record); };
async function meet(one, other) {
  for (let round = 0; round < 2; round++) { await one.level(); exchange(one, other); await other.level(); exchange(other, one); }
}

test('a repository set up on the server brings its settings along, and later changes follow both ways', async t => {
  const server = await device(t, 'server', { keeps: true, project: { whenReady: 'push', instructions: ['Use tabs.'] } }), laptop = await device(t, 'laptop', { project: { validation: [], name: 'my copy' } });
  await meet(server, laptop);
  assert.deepEqual([laptop.current().name, laptop.current().whenReady, laptop.current().instructions], ['player', 'push', ['Use tabs.']]);
  await laptop.library.act({ action: 'change', id, key: 'whenReady', value: 'pull-request' });
  await server.live.settingsRegistry.set('repository.review', true, { repository: server.project.id });
  await meet(laptop, server); await meet(server, laptop);
  for (const place of [server, laptop]) assert.deepEqual([place.current().whenReady, place.current().review], ['pull-request', true]);
  assert.deepEqual(Object.keys((await laptop.item()).on).sort(), ['laptop', 'server']);
});

test('nothing more is sent once both sides agree', async t => {
  const server = await device(t, 'server', { keeps: true }), laptop = await device(t, 'laptop', { project: { validation: [] } });
  await meet(server, laptop);
  const before = [server.sync.records.revision, laptop.sync.records.revision];
  await server.level(); await laptop.level();
  assert.deepEqual([server.sync.records.revision, laptop.sync.records.revision], before);
});

test('commands from another device wait until they are allowed here, and a decline holds until they change', async t => {
  const server = await device(t, 'server', { keeps: true }), laptop = await device(t, 'laptop', { project: { validation: [] } });
  await meet(server, laptop);
  assert.deepEqual(laptop.current().validation, []);
  const { needs } = await laptop.item();
  assert.equal(needs.kind, 'commands'); assert.match(needs.lines[0], /require/);
  await assert.rejects(laptop.library.act({ action: 'commands', id, key: 'something else', allow: true }), /changed/);
  await laptop.library.act({ action: 'commands', id, key: needs.key, allow: false });
  await meet(laptop, server);
  assert.deepEqual([(await laptop.item()).needs, laptop.current().validation.length, server.current().validation.length], [null, 0, 1]);
  await server.live.saveProject({ ...server.current(), confirmed: true, validation: [unitCheck, { id: 'lint', command: 'node', args: ['--check', 'a.js'] }] }, server.project.id);
  await meet(server, laptop);
  const again = (await laptop.item()).needs;
  await laptop.library.act({ action: 'commands', id, key: again.key, allow: true });
  assert.deepEqual(laptop.current().validation.map(check => check.id), ['unit', 'lint']);
  await meet(laptop, server);
  assert.equal((await laptop.item()).needs, null);
});

test('a line that looks like a secret stays on its device', async t => {
  const secret = `Use ghp_${'a'.repeat(30)}`, server = await device(t, 'server', { keeps: true }), laptop = await device(t, 'laptop', { project: { validation: [], instructions: [secret] } });
  await meet(server, laptop);
  await server.live.settingsRegistry.set('repository.instructions', ['Use tabs.'], { repository: server.project.id });
  await meet(server, laptop);
  assert.deepEqual([...laptop.current().instructions].sort(), ['Use tabs.', secret].sort());
  assert.doesNotMatch(JSON.stringify(server.sync.records.all()), /ghp_/);
});

test('a repository taken off a device keeps its folder, its chats and its settings, and comes back as it was', async t => {
  const server = await device(t, 'server', { keeps: true }), laptop = await device(t, 'laptop', { project: { validation: [] } }), before = laptop.project.id;
  await laptop.live.settingsRegistry.set('desktop.workspaces', [{ id: '10000000-0000-4000-8000-000000000001', name: 'Music', projectIds: [before] }]);
  await meet(server, laptop);
  await commit(laptop.repo, 'new.txt');
  await assert.rejects(laptop.library.act({ action: 'remove', id }), /1 change only on this device/);
  await git(laptop.repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  await laptop.library.act({ action: 'remove', id });
  assert.deepEqual([laptop.live.projects.length, laptop.live.settingsRegistry.get('desktop.workspaces')[0].projectIds], [0, []]);
  await meet(laptop, server);
  assert.deepEqual(Object.keys((await server.item()).on), ['server']);
  assert.equal(server.live.projects.length, 1);
  await laptop.library.act({ action: 'bring', id });
  while (laptop.copies.jobs.get(remote).state === 'cloning') await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual([laptop.current()?.id, laptop.live.settingsRegistry.get('desktop.workspaces')[0].projectIds], [before, [before]]);
});

test('work that is only here is counted and pushed without force', async t => {
  const laptop = await device(t, 'laptop', { origin: null }), bare = join(laptop.dir, 'player.git');
  await git(laptop.dir, ['init', '--bare', '-b', 'main', bare]); await git(laptop.repo, ['remote', 'add', 'origin', bare]);
  await commit(laptop.repo, 'one.txt');
  const own = async () => (await laptop.library.view()).items[0], local = await own();
  await laptop.library.act({ action: 'push', id: local.id });
  assert.equal(await git(bare, ['rev-parse', 'main']), await git(laptop.repo, ['rev-parse', 'main']));
  assert.equal((await own()).on.laptop.unpushed, 0);
  await git(laptop.repo, ['commit', '--amend', '--allow-empty', '-m', 'Rewritten', '--author', 'Test <test@localhost>', '--no-verify']).catch(() => {});
  await git(laptop.repo, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '--amend', '-m', 'Rewritten']);
  await assert.rejects(laptop.library.act({ action: 'push', id: local.id }), /was not pushed/);
});

test('a repository that only a computer has asks for its place on the server, which clones it and trusts only a managing device', async t => {
  const server = await device(t, 'server', { keeps: true, origin: 'https://example.com/team/other.git' }), laptop = await device(t, 'laptop'), cloned = [];
  await laptop.level();
  assert.deepEqual((await laptop.item()).needs, { kind: 'home' });
  server.copies.clone = async place => { cloned.push(place.path); return new Promise(() => {}); };
  laptop.sync.tick = async () => exchange(laptop, server);
  laptop.sync.remote = () => ({ call: async (path, data) => server.library.receive(data) });
  await laptop.library.act({ action: 'send', id });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual([cloned, (await laptop.item()).job.state], [['team/player.git'], 'cloning']);
  assert.equal(server.sync.repositories.allowed.get(id), commandsKey({ validation: laptop.current().validation, setup: [], checkScopes: [] }));
  await assert.rejects(server.library.receive({ remote, name: 'player', place: { host: 'evil.example', path: 'x/y', ssh: false } }), /Unsupported/);
});

test('a chat or a workflow that uses a repository keeps it here', async t => {
  const laptop = await device(t, 'laptop');
  await laptop.level();
  laptop.engine.store.state.workflows = [{ projectId: laptop.project.id }];
  await assert.rejects(laptop.library.act({ action: 'remove', id }), /workflow here uses player/);
  assert.equal(laptop.live.projects.length, 1);
});

test('a profile that stays on one computer lists its repositories and asks for nothing', async t => {
  const laptop = await device(t, 'laptop', { origin: null });
  laptop.sync.config = null;
  const { home, items } = await laptop.library.view();
  assert.deepEqual([home, items.map(({ name, needs }) => [name, needs])], [null, [['player', null]]]);
});
