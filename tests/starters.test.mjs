import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateConnector } from '../src/connectors/contract.mjs';
import { connectionSwitches } from '../src/connectors/setup.mjs';
import { git } from '../src/local-tools.mjs';
import { rest } from '../src/library/resting.mjs';
import { Store } from '../src/store.mjs';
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

const note = live => live.starters.remotes.list();
const settleNote = (live, project, action) => live.starters.remotes.act({ project, action });

test('a private repository that was refused is remembered, and made when it is tried again', async t => {
  const behave = { fails: 'https://me:secret@code.example refused. The token may not create repositories.' }, { live, create, useHost, code, remote } = await fixture(t, { host: behave }); useHost();
  const { project, missing } = await create({ host: true }), { problem } = note(live)[0];
  assert.deepEqual(problem, { host: 'Code Host', connector: 'codehost', action: 'make', made: false, permitted: true, message: 'https://code.example refused. The token may not create repositories.' }); assert.deepEqual(missing, problem);
  live.engine.store.save(); assert.doesNotMatch(JSON.stringify(live.engine.store.state.missingRemotes), /secret/);
  assert.equal((await settleNote(live, project.id, 'retry')).problem.message, problem.message);
  live.setGlobalConnector({ id: 'codehost', actions: { make: false } }); assert.equal(note(live)[0].problem.permitted, false);
  live.setGlobalConnector({ id: 'codehost', actions: { make: true } }); behave.fails = null;
  assert.deepEqual(await settleNote(live, project.id, 'retry'), { problem: null }); assert.deepEqual(note(live), []);
  assert.equal(await git(remote, ['rev-parse', 'main']), await git(project.path, ['rev-parse', 'HEAD'])); assert.equal(code.calls.length, 3);
  assert.deepEqual(live.projects.find(item => item.id === project.id).connectors.codehost.settings, { address: 'https://code.example', repository: '' });
});

test('a retry after a failed push only pushes, and never replaces what the remote has', async t => {
  const { live, dir, create, useHost, code, remote, repo } = await fixture(t, { remoteReady: false }); useHost();
  const { project } = await create({ host: true }); assert.equal(note(live)[0].problem.made, true); assert.match(note(live)[0].problem.message, /was made, but the first push/);
  await git(dir, ['init', '--bare', '-b', 'main', remote]); await git(repo, ['push', remote, 'HEAD:refs/heads/main']);
  const theirs = await git(remote, ['rev-parse', 'main']); assert.match((await settleNote(live, project.id, 'retry')).problem.message, /first push did not go through/); assert.equal(await git(remote, ['rev-parse', 'main']), theirs);
  await git(remote, ['update-ref', '-d', 'refs/heads/main']); assert.deepEqual(await settleNote(live, project.id, 'retry'), { problem: null });
  assert.equal(code.calls.length, 1); assert.equal(await git(remote, ['rev-parse', 'main']), await git(project.path, ['rev-parse', 'HEAD']));
  assert.deepEqual(live.projects.find(item => item.id === project.id).connectors.codehost.settings, { address: 'https://code.example', repository: '' });
});

test('a repository the host already has is refused, until the owner names its address', async t => {
  const behave = {}, { live, create, useHost, remote, code, folder } = await fixture(t, { host: behave }); useHost();
  await create({ host: true }); mkdirSync(join(folder, 'again'));
  const { project } = await create({ host: true, folder: join(folder, 'again') }); assert.match(note(live)[0].problem.message, /already a repository called paper-boat/);
  assert.match((await settleNote(live, project.id, 'retry')).problem.message, /already a repository/); assert.equal(await git(project.path, ['remote']), '');
  const own = remote.replace('remote.git', 'own.git'); await git(folder, ['init', '--bare', '-b', 'main', own]); await git(project.path, ['remote', 'add', 'origin', own]);
  const before = code.calls.length; assert.deepEqual(await settleNote(live, project.id, 'retry'), { problem: null }); assert.equal(code.calls.length, before);
  assert.equal(await git(own, ['rev-parse', 'main']), await git(project.path, ['rev-parse', 'HEAD']));
});

test('a stop in the middle leaves a note too', async t => {
  let kept, engine; const behave = { get fails() { kept = Object.values(new Store(engine.dataDir).state.missingRemotes); return null; } }, made = await fixture(t, { host: behave }); engine = made.engine; made.useHost();
  await made.create({ host: true }); assert.deepEqual(kept.map(({ message, made: done }) => [message, done]), [['dispatch stopped before this was finished.', undefined]]); assert.deepEqual(note(made.live), []);
});

test('the note stays in place while it is tried again, and nothing else starts meanwhile', async t => {
  const seen = [], behave = { fails: 'No.' }, { live, create, useHost } = await fixture(t, { host: behave }); useHost();
  behave.during = () => { seen.push(note(live).map(({ problem }) => [problem.busy, problem.message])); };
  const { project } = await create({ host: true }), retry = settleNote(live, project.id, 'retry');
  behave.during = async () => { seen.push(note(live).map(({ problem }) => [problem.busy, problem.message])); for (const action of ['retry', 'dismiss']) await assert.rejects(settleNote(live, project.id, action), /already being made/); };
  assert.equal((await retry).problem.busy, undefined); assert.deepEqual(seen, [[], [[true, 'Trying again.']]]);
});

test('the note survives a restart, and goes when it is dismissed, pushed by hand or its repository is taken off', async t => {
  const { live, engine, dir, create, useHost, remote } = await fixture(t, { remoteReady: false }); useHost();
  const first = await create({ host: true }), second = await create({ name: 'Kite', host: true }), third = await create({ name: 'Drum', host: true }); assert.equal(note(live).length, 3);
  assert.match(new Store(engine.dataDir).state.missingRemotes[first.project.id].message, /first push/);
  assert.deepEqual(await settleNote(live, first.project.id, 'dismiss'), { problem: null }); assert.deepEqual(note(live).map(({ name }) => name), ['Kite', 'Drum']);
  await git(dir, ['init', '--bare', '-b', 'main', remote]); await git(second.project.path, ['push', 'origin', 'main']); assert.deepEqual(note(live).map(({ name }) => name), ['Drum']);
  await rest(live, live.projects.find(({ id }) => id === third.project.id)); assert.deepEqual(note(live), []); assert.deepEqual(engine.store.state.missingRemotes, {});
  await assert.rejects(settleNote(live, third.project.id, 'retry'), /no longer on this device/); await assert.rejects(settleNote(live, first.project.id, 'force'), /Choose to try again/);
});

test('the contract refuses a starter without its hook, a read action or an unknown switch', () => {
  const change = edit => { const connector = starterDouble(); edit(connector); return () => validateConnector(connector); };
  assert.ok(change(() => {})());
  assert.throws(change(connector => { delete connector.starter; }), /come together/); assert.throws(change(connector => { delete connector.actions.start; }), /come together/);
  assert.throws(change(connector => { connector.actions.start.access = 'read'; }), /needs a write action/);
  assert.throws(change(connector => { connector.starter.actions = ['nothing']; }), /action ids/); assert.throws(change(connector => { connector.starter.folder = 'relative'; }), /folder starting/);
});
