import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../src/local-tools.mjs';
import { validateConnector } from '../src/connectors/contract.mjs';
import { readyDelivery } from '../src/when-ready.mjs';
import { readMessage } from '../src/agent-message.mjs';
import { landable } from '../src/landing.mjs';
import { publishable } from '../src/pull-requests.mjs';
import { taskState } from '../src/board-state.mjs';
import { turnBody } from '../src/sync/collect.mjs';
import { forgeDouble, forgeOn, pushesWithGit } from './forge-double.mjs';
import { liveFixture, settle, temporaryRepository, unitCheck } from './live-double.mjs';

const identity = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com'];
const writes = files => ({ workspace }) => {
  for (const [name, content] of Object.entries(files)) writeFileSync(join(workspace, name), content);
  return { outcome: 'completed', sessionId: 'session-1', summary: 'Done' };
};
const byText = entries => options => (Object.entries(entries).find(([text]) => options.prompt.includes(text))?.[1] ?? writes({ 'value.txt': 'changed' }))(options);

async function remoteFixture(t, { behavior, services, project: input } = {}) {
  const fixture = await liveFixture(t, { desktop: true, behavior, services }), { dir, repo, live } = fixture, origin = join(dir, 'origin.git'), other = join(dir, 'other');
  await git(dir, ['clone', '--quiet', '--bare', repo, origin]);
  await git(repo, ['remote', 'add', 'origin', origin]);
  await git(dir, ['clone', '--quiet', origin, other]);
  if (input) await live.saveProject({ ...fixture.project, confirmed: true, ...input }, fixture.project.id);
  const elsewhere = async (files, message = 'From elsewhere') => {
    await git(other, ['pull', '--quiet', 'origin', 'main']);
    for (const [name, content] of Object.entries(files)) writeFileSync(join(other, name), content);
    await git(other, ['add', '-A']); await git(other, [...identity, 'commit', '-m', message]); await git(other, ['push', '--quiet', 'origin', 'main']);
  };
  return { ...fixture, origin, other, elsewhere, onRemote: name => git(origin, ['show', `main:${name}`]), subjects: () => git(origin, ['log', '--format=%s', 'main']).then(text => text.split('\n')) };
}
async function ready({ live, engine, project }, input = 'Change the value') {
  const run = await live.create({ projectId: project.id, input }); await settle(engine, run);
  assert.equal(run.status, 'ready', JSON.stringify(run.events.at(-1))); return run;
}
async function push({ live, engine }, run) {
  const landing = await live.landings.create({ runIds: [run.id], push: true });
  await settle(engine, landing); return landing;
}
const messages = run => JSON.stringify(run.events.map(event => event.message));

test('a push puts one tested commit on the remote branch, moves the local branch along and lets the chat go on', async t => {
  const f = await remoteFixture(t), run = await ready(f), before = await git(f.origin, ['rev-parse', 'main']);
  assert.equal(await git(f.origin, ['rev-parse', 'main']), before, 'a ready change is not pushed by itself');
  const landing = await push(f, run), head = await git(f.origin, ['rev-parse', 'main']);
  assert.equal(landing.status, 'ready', messages(landing)); assert.match(landing.events.at(-1).message, /^Pushed 1 task to main at /);
  assert.equal(landing.checks[0].status, 'passed');
  assert.deepEqual(await f.subjects(), [run.title, 'Initial']);
  assert.equal(await git(f.repo, ['rev-parse', 'main']), head); assert.equal(await git(f.repo, ['status', '--porcelain']), '');
  assert.equal(run.landed.pushed, true); assert.equal(run.landed.commit, head); assert.equal(landable(run), false); assert.equal(publishable(run), false);
  assert.equal(taskState({ latest: run }), 'completed'); assert.equal(existsSync(landing.workspace), false);
  assert.equal(await git(run.workspace, ['rev-parse', 'HEAD']), head);
  const shared = await turnBody(run, { runs: f.engine.runs, projects: [], project: null, remotes: { of: async () => null } });
  assert.deepEqual([shared.branch, shared.commit, shared.pushed], ['main', head, true], 'other devices look for the change on the base branch');
});

test('after a push the other device still reads this chat’s own diff and its test results', async t => {
  const record = { scope: 'change', scenario: 'The value changes', input: 'Open it', expected: 'changed', observed: 'changed' };
  const f = await remoteFixture(t, { behavior: options => ({ ...writes({ 'value.txt': 'changed' })(options), summary: `Changed it.\n\nDISPATCH_PROOF: ${JSON.stringify(record)}\nDISPATCH_REMAINING:\n- Try a phone\nDISPATCH_COMMIT: fix: change the value` }) }), run = await ready(f);
  await f.elsewhere({ 'other.txt': 'theirs' }); await push(f, run);
  assert.equal(run.landed.pushed, true); assert.doesNotMatch(await git(f.origin, ['log', '--format=%B', 'main']), /DISPATCH_|scenario/);
  const { diff } = await f.live.diff(run.id); assert.match(diff, /\+changed/); assert.doesNotMatch(diff, /theirs/);
  const shared = await turnBody(run, { runs: f.engine.runs, projects: [], project: null, remotes: { of: async () => null } }), message = readMessage(shared.answer);
  assert.deepEqual([shared.files, shared.branch, shared.pushed], [['value.txt'], 'main', true]);
  assert.deepEqual([message.prose, message.proofs.map(item => item.result), message.remaining], ['Changed it.', ['passed'], ['Try a phone']]);
});

test('a reply after a push is a new change on top of it, and unrelated edits in the checkout stay', async t => {
  const f = await remoteFixture(t, { behavior: byText({ 'Add the second file': writes({ 'second.txt': 'two' }) }) }), run = await ready(f);
  await push(f, run); await f.elsewhere({ 'other.txt': 'theirs' });
  const next = await f.live.followup(run.id, { input: 'Add the second file' }); await settle(f.engine, next);
  assert.equal(next.status, 'ready', messages(next)); assert.deepEqual(next.changedPaths, ['second.txt']);
  writeFileSync(join(f.repo, 'value.txt'), 'my own edit');
  const landing = await push(f, next);
  assert.equal(landing.status, 'ready', messages(landing)); assert.equal((await f.subjects()).length, 4);
  assert.equal(await f.onRemote('second.txt'), 'two'); assert.equal(await f.onRemote('other.txt'), 'theirs');
  assert.equal(readFileSync(join(f.repo, 'value.txt'), 'utf8'), 'my own edit'); assert.equal(await git(f.repo, ['rev-parse', 'main']), next.landed.commit);
});

test('commits already on the remote are brought in before the checks run', async t => {
  const f = await remoteFixture(t), run = await ready(f);
  await f.elsewhere({ 'other.txt': 'theirs' });
  const landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.deepEqual(await f.subjects(), [run.title, 'From elsewhere', 'Initial']);
  assert.equal(readFileSync(join(f.repo, 'other.txt'), 'utf8'), 'theirs');
});

const movesDuringPush = (f, times) => {
  const send = f.live.landings.pushing.branches.send; let left = times;
  f.live.landings.pushing.branches.send = async function (...args) { if (left-- > 0) await f.elsewhere({ [`moved-${left}.txt`]: 'theirs' }); return send.apply(this, args); };
};

test('a remote that moves during the push is brought in and pushed once more, never forced', async t => {
  const f = await remoteFixture(t), run = await ready(f); movesDuringPush(f, 1);
  const landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.match(messages(landing), /main moved on the remote/);
  assert.deepEqual(await f.subjects(), [run.title, 'From elsewhere', 'Initial']);
});

test('a remote that keeps moving stops after one retry with the change intact', async t => {
  const f = await remoteFixture(t), run = await ready(f); movesDuringPush(f, 5);
  const landing = await push(f, run);
  assert.equal(landing.status, 'blocked'); assert.match(f.live.landings.pushProblem(run).message, /moved on the remote again/);
  assert.deepEqual(await f.subjects(), ['From elsewhere', 'From elsewhere', 'Initial']); assert.equal(landable(run), true);
});

test('a conflict with the remote goes back to the chat, then the resolved change is pushed', async t => {
  const f = await remoteFixture(t, { behavior: byText({ 'dispatch is landing': writes({ 'note.txt': 'theirs\nmine\n' }), 'Write the note': writes({ 'value.txt': 'changed', 'note.txt': 'mine\n' }) }) });
  const run = await ready(f, 'Write the note'); await f.elsewhere({ 'note.txt': 'theirs\n' });
  const landing = await push(f, run), resolved = f.engine.get(landing.landing.items[0].resolutionRunId);
  assert.equal(landing.status, 'ready', messages(landing)); assert.equal(resolved.previousRunId, run.id);
  assert.equal(await f.onRemote('note.txt'), 'theirs\nmine'); assert.equal(resolved.landed.pushed, true);
});

test('uncommitted edits in the saved checkout survive a push that changes the same file', async t => {
  const f = await remoteFixture(t), run = await ready(f), local = await git(f.repo, ['rev-parse', 'main']);
  writeFileSync(join(f.repo, 'value.txt'), 'my own edit'); writeFileSync(join(f.repo, 'scratch.txt'), 'untracked');
  const landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.equal(await f.onRemote('value.txt'), 'changed');
  assert.equal(readFileSync(join(f.repo, 'value.txt'), 'utf8'), 'my own edit'); assert.equal(readFileSync(join(f.repo, 'scratch.txt'), 'utf8'), 'untracked');
  assert.equal(await git(f.repo, ['rev-parse', 'main']), local); assert.deepEqual(run.landed.notes, [{ repository: f.project.name, path: f.repo, reason: 'it has uncommitted changes to value.txt' }]);
});

test('an untracked file the push would overwrite keeps the checkout where it is', async t => {
  const f = await remoteFixture(t, { behavior: byText({ 'Add notes': writes({ 'value.txt': 'changed', 'notes.txt': 'pushed' }) }) }), run = await ready(f, 'Add notes');
  writeFileSync(join(f.repo, 'notes.txt'), 'mine');
  assert.equal((await push(f, run)).status, 'ready');
  assert.equal(readFileSync(join(f.repo, 'notes.txt'), 'utf8'), 'mine'); assert.match(run.landed.notes[0].reason, /^the push also adds notes\.txt, which you have there/);
});

test('local commits that were never pushed are neither published nor moved', async t => {
  const f = await remoteFixture(t), run = await ready(f);
  writeFileSync(join(f.repo, 'private.txt'), 'not yet'); await git(f.repo, ['add', '-A']); await git(f.repo, [...identity, 'commit', '-m', 'Not pushed yet']);
  const local = await git(f.repo, ['rev-parse', 'main']), landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.deepEqual(await f.subjects(), [run.title, 'Initial']);
  assert.equal(await git(f.repo, ['rev-parse', 'main']), local); assert.equal(run.landed.notes[0].reason, 'main has commits you have not pushed');
});

test('a protected branch refuses the push, and the change stays ready for a pull request', async t => {
  const f = await remoteFixture(t), run = await ready(f), hook = join(f.origin, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "main is protected: changes must be made through a pull request" >&2\nexit 1\n'); chmodSync(hook, 0o755);
  const landing = await push(f, run), problem = f.live.landings.pushProblem(run);
  assert.equal(landing.status, 'blocked', messages(landing)); assert.match(problem.message, /main was not pushed: main is protected: changes must be made through a pull request.*open one instead/);
  assert.deepEqual(await f.subjects(), ['Initial']); assert.equal(run.landed, undefined);
  assert.equal(landable(run), true); assert.equal(publishable(run), true); assert.equal(existsSync(landing.workspace), false);
});

test('linked repositories are pushed together, and a reply starts from both', async t => {
  const linked = await temporaryRepository(), linkedOrigin = join(linked.dir, 'origin.git');
  t.after(() => rmSync(linked.dir, { recursive: true, force: true }));
  await git(linked.dir, ['clone', '--quiet', '--bare', linked.repo, linkedOrigin]); await git(linked.repo, ['remote', 'add', 'origin', linkedOrigin]);
  const behavior = options => { writes({ 'value.txt': 'changed' })(options); const member = f.engine.runs[0].linked[0]; if (!options.prompt.includes('Only here')) writeFileSync(join(member.workspace, 'value.txt'), 'changed'); else writeFileSync(join(options.workspace, 'here.txt'), 'x'); return { outcome: 'completed', sessionId: 'session-1', summary: 'Done' }; };
  const f = await remoteFixture(t, { behavior });
  const member = await f.live.saveProject({ name: 'shared-library', repositoryPath: linked.repo, baseBranch: 'main', confirmed: true, validation: [unitCheck] });
  await f.live.saveProject({ ...f.project, confirmed: true, linked: [member.id] }, f.project.id);
  const run = await ready(f), landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.equal(await f.onRemote('value.txt'), 'changed'); assert.equal(await git(linkedOrigin, ['show', 'main:value.txt']), 'changed');
  const next = await f.live.followup(run.id, { input: 'Only here' }); await settle(f.engine, next);
  assert.equal(next.status, 'ready', messages(next)); assert.deepEqual(next.changedPaths, ['here.txt']); assert.equal(next.linked[0].headSha === next.linked[0].baseSha || !next.linked[0].headSha, true);
});

test('a repository without a remote is refused before anything starts', async t => {
  const f = await liveFixture(t, { desktop: true }), run = await ready(f), before = f.engine.runs.length;
  await assert.rejects(f.live.landings.create({ runIds: [run.id], push: true }), /has no Git remote called origin/);
  assert.equal(f.engine.runs.length, before);
});

test('the connector the repository uses pushes the base branch when its push action is on', async t => {
  const forge = pushesWithGit(forgeDouble()), f = await remoteFixture(t, { services: { connectors: [forge.connector] }, project: { connectors: forgeOn() } });
  const run = await ready(f), landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.deepEqual(forge.of('push').map(call => call.branch), ['main']); assert.equal((await f.subjects()).length, 2);
  assert.equal(run.landed.commitUrl, `https://forge.example/repo/commit/${run.landed.commit}`);
});

test('a connector whose push switch is off stops the push, and plain Git never takes over', async t => {
  const forge = pushesWithGit(forgeDouble()), connectors = forgeOn(); connectors.forge.actions.push = false;
  const f = await remoteFixture(t, { services: { connectors: [forge.connector] }, project: { connectors } }), run = await ready(f), before = f.engine.runs.length;
  await assert.rejects(f.live.landings.create({ runIds: [run.id], push: true }), error => error.status === 409 && error.message === `Pushing is turned off for Example Forge in ${f.project.name}.`);
  assert.equal(f.engine.runs.length, before); assert.deepEqual(await f.subjects(), ['Initial']); assert.equal(landable(run), true);
  assert.deepEqual(f.live.landings.pushing.branches.switchedOff(f.live.projects[0]), { projectId: f.project.id, repository: f.project.name, connector: 'forge', name: 'Example Forge', action: 'push' });
});

test('a push switch turned off while the checks run still stops the push', async t => {
  const forge = pushesWithGit(forgeDouble()), f = await remoteFixture(t, { services: { connectors: [forge.connector] }, project: { connectors: forgeOn() } }), run = await ready(f);
  const check = f.live.landings.check; f.live.landings.check = async function (...args) { f.live.setConnector(f.project.id, { forge: { actions: { push: false } } }); return check.apply(this, args); };
  const landing = await push(f, run);
  assert.equal(landing.status, 'blocked', messages(landing)); assert.match(f.live.landings.pushProblem(run).message, /Pushing is turned off for Example Forge/);
  assert.deepEqual(await f.subjects(), ['Initial']); assert.deepEqual(forge.of('push'), []);
});

test('a checkout Git cannot read after the push is reported, and the push still counts', async t => {
  const f = await remoteFixture(t), run = await ready(f), { pushing } = f.live.landings;
  pushing.follow = async () => { throw new Error('fatal: bad object'); };
  const landing = await push(f, run);
  assert.equal(landing.status, 'ready', messages(landing)); assert.equal((await f.subjects()).length, 2);
  assert.equal(run.landed.notes[0].reason, 'Git could not move it forward'); assert.equal(run.landed.commitUrl, null);
});

test('a connector that is not used here leaves the push to plain Git', async t => {
  const forge = forgeDouble(), f = await remoteFixture(t, { services: { connectors: [forge.connector] } }), run = await ready(f);
  assert.equal((await push(f, run)).status, 'ready'); assert.deepEqual(forge.of('push'), []); assert.equal((await f.subjects()).length, 2);
});

test('a connector can suggest pushing, and the owner’s own choice always wins', async t => {
  const forge = forgeDouble(); forge.connector.suggests = { delivery: 'push' };
  const { live, project } = await liveFixture(t, { desktop: true, services: { connectors: [forge.connector] } }), registry = live.settingsRegistry, at = { repository: project.name };
  assert.equal(registry.get('repository.whenReady', at), 'suggested');
  assert.deepEqual(readyDelivery(project, live.connectorList), { delivery: 'pull-request', suggestedBy: null }, 'an unused connector suggests nothing');
  live.setConnector(project.id, { forge: true });
  assert.deepEqual(readyDelivery(project, live.connectorList), { delivery: 'push', suggestedBy: 'Example Forge' });
  await registry.set('repository.whenReady', 'pull-request', at);
  assert.deepEqual(readyDelivery(project, live.connectorList), { delivery: 'pull-request', suggestedBy: null });
  await assert.rejects(registry.set('repository.whenReady', 'force', at), /one of/);
  await assert.rejects(live.saveProject({ ...project, confirmed: true, whenReady: 'force' }, project.id), /must be one of/);
});

test('a connector suggestion outside the contract is refused', () => {
  const connector = suggests => ({ ...forgeDouble().connector, suggests });
  assert.doesNotThrow(() => validateConnector(connector({ delivery: 'push' })));
  for (const wrong of [{ delivery: 'force' }, { merge: true }, 'push']) assert.throws(() => validateConnector(connector(wrong)), /suggests supports delivery/);
});
