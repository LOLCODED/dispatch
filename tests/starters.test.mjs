import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateConnector } from '../src/connectors/contract.mjs';
import { connectionSwitches } from '../src/connectors/setup.mjs';
import { git } from '../src/local-tools.mjs';
import { readyDelivery } from '../src/when-ready.mjs';
import { liveFixture, settle } from './live-double.mjs';
import { hostDouble, starterDouble } from './starter-double.mjs';

async function fixture(t, { kit = {}, host = {}, remoteReady = true } = {}) {
  const connectors = [], made = await liveFixture(t, { services: { connectors } }), { live, dir, project } = made;
  const remote = join(dir, 'remote.git'), code = hostDouble({ remote, behave: host }), folder = join(dir, 'work');
  mkdirSync(folder); if (remoteReady) await git(dir, ['init', '--bare', '-b', 'main', remote]);
  live.registry.add(starterDouble({ behave: kit })); live.registry.add(code.connector);
  live.setGlobalConnector({ id: 'kit', enabled: true, actions: { start: true } });
  const create = input => live.starters.create({ connector: 'kit', name: 'Paper Boat', folder, confirmed: true, ...input });
  const useHost = () => { live.setConnector(project.id, { codehost: { enabled: true, actions: { push: true }, settings: { address: 'https://code.example', repository: 'me/other' } } }); live.setGlobalConnector({ id: 'codehost', actions: { make: true } }); };
  return { ...made, remote, code, folder: realpathSync(folder), create, useHost };
}

test('a starter becomes a repository with a first commit and only the suggested switches', async t => {
  const { live, folder, create } = await fixture(t), { project, prompt, problem } = await create({ idea: 'Fold it.' });
  assert.equal(project.path, join(folder, 'paper-boat')); assert.equal(prompt, 'Start Paper Boat. Fold it.'); assert.equal(problem, null);
  const saved = live.projects.find(item => item.id === project.id);
  assert.deepEqual(saved.connectors.kit, { enabled: true, actions: { look: true }, settings: {} }); assert.equal(saved.baseBranch, 'main');
  assert.equal(await git(project.path, ['log', '--format=%s']), 'Start Paper Boat'); assert.equal(await git(project.path, ['status', '--porcelain']), '');
  assert.equal(live.starters.list()[0].folder, folder); assert.equal(live.settingsRegistry.get('connectors.kit.folder'), folder);
});

test('an existing folder, a bad name, a missing place or a failed start leaves everything as it was', async t => {
  const { live, folder, create, repo } = await fixture(t), before = live.projects.length;
  mkdirSync(join(folder, 'paper-boat')); writeFileSync(join(folder, 'paper-boat', 'mine.txt'), 'mine');
  await assert.rejects(create(), /already a folder named paper-boat\./); assert.ok(existsSync(join(folder, 'paper-boat', 'mine.txt')));
  for (const name of ['', '   ', '../out', 'a\\b', '!!', 'x'.repeat(61)]) await assert.rejects(create({ name }), /name of up to 60/);
  await assert.rejects(create({ name: 'Kite', folder: join(folder, 'no', 'where') }), /There is no folder/); assert.ok(!existsSync(join(folder, 'no')));
  await assert.rejects(create({ name: 'Kite', folder: repo }), /inside a Git repository/);
  await assert.rejects(create({ name: 'Kite', confirmed: false }), /Confirm/); await assert.rejects(create({ connector: 'codehost' }), /Nothing here/);
  assert.equal(live.projects.length, before);
});

test('a connector that names a folder elsewhere is not believed', async t => {
  const { live, create, repo } = await fixture(t, { kit: { answer: { path: '/' } } }), before = live.projects.length;
  await assert.rejects(create(), /did not say where/); assert.equal(live.projects.length, before); assert.ok(existsSync(repo));
});

test('a starter shows once its connector is on, and does nothing while its switch is off', async t => {
  const { live, create, folder } = await fixture(t);
  live.setGlobalConnector({ id: 'kit', actions: { start: false } });
  assert.equal(live.starters.list()[0].permitted, false); await assert.rejects(create(), /switched off/); assert.ok(!existsSync(join(folder, 'paper-boat')));
  assert.equal(connectionSwitches(live.connectors).find(({ id }) => id === 'kit').starter, 'New sketch');
  live.setGlobalConnector({ id: 'kit', enabled: false }); assert.deepEqual(live.starters.list(), []);
  assert.equal(connectionSwitches(live.connectors).find(({ id }) => id === 'kit').starter, undefined);
});

test('the private repository is made and pushed only when asked, with the settings of a repository like it', async t => {
  const { live, create, useHost, code, remote } = await fixture(t);
  assert.equal(live.starters.list()[0].host, null); await assert.rejects(create({ host: true }), /No repository here uses/);
  useHost(); assert.deepEqual([live.starters.list()[0].host.like, live.starters.list()[0].host.permitted], ['repo', true]);
  await create({ name: 'Kite' }); assert.equal(code.calls.length, 0);
  const { project, problem } = await create({ host: true }); assert.equal(problem, null);
  assert.deepEqual(code.calls[0].request, { workspace: project.path, name: 'paper-boat', remote: null });
  assert.equal(await git(remote, ['rev-parse', 'main']), await git(project.path, ['rev-parse', 'HEAD']));
  assert.deepEqual(live.projects.find(item => item.id === project.id).connectors.codehost, { enabled: true, actions: { push: true }, settings: { address: 'https://code.example', repository: '' } });
});

test('a chat in something new is offered a push to its base branch, on top of the first one', async t => {
  const { live, engine, create, useHost, remote } = await fixture(t); useHost();
  const { project } = await create({ host: true }), first = await git(remote, ['rev-parse', 'main']), saved = live.projects.find(item => item.id === project.id);
  assert.deepEqual(readyDelivery(saved, live.connectorList), { delivery: 'push', suggestedBy: 'Starter Kit' });
  const run = await live.create({ projectId: project.id, input: 'Change the value' }); await settle(engine, run); assert.equal(run.status, 'ready', JSON.stringify(run.events.at(-1)));
  assert.equal(live.landings.pushing.branches.switchedOff(saved), null); assert.equal(await git(remote, ['rev-parse', 'main']), first);
  const landing = await live.landings.create({ runIds: [run.id], push: true }); await settle(engine, landing); assert.equal(landing.status, 'ready', JSON.stringify(landing.events.at(-1)));
  assert.equal(await git(remote, ['rev-parse', 'main^']), first); assert.equal(await git(remote, ['show', 'main:value.txt']), 'changed');
  assert.equal(await git(project.path, ['rev-parse', 'main']), await git(remote, ['rev-parse', 'main']));
});

test('a remote that fails leaves the new repository usable and says why', async t => {
  const refused = await fixture(t, { host: { fails: 'The token may not create repositories.' } }); refused.useHost();
  const first = await refused.create({ host: true }); assert.match(first.problem, /may not create/); assert.ok(refused.live.projects.some(({ id }) => id === first.project.id));
  const gone = await fixture(t, { remoteReady: false }); gone.useHost();
  assert.match((await gone.create({ host: true })).problem, /was made, but the first push/);
  gone.live.setGlobalConnector({ id: 'codehost', actions: { make: false } });
  assert.match((await gone.create({ name: 'Kite', host: true })).problem, /switched off/);
});

test('the contract refuses a starter without its hook, a read action or an unknown switch', () => {
  const change = edit => { const connector = starterDouble(); edit(connector); return () => validateConnector(connector); };
  assert.ok(change(() => {})());
  assert.throws(change(connector => { delete connector.starter; }), /come together/); assert.throws(change(connector => { delete connector.actions.start; }), /come together/);
  assert.throws(change(connector => { connector.actions.start.access = 'read'; }), /needs a write action/);
  assert.throws(change(connector => { connector.starter.actions = ['nothing']; }), /action ids/); assert.throws(change(connector => { connector.starter.folder = 'relative'; }), /folder starting/);
});
