import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeConnector, validateConnector } from '../src/connectors/contract.mjs';
import { readOutcome, ResultActions } from '../src/result-actions.mjs';
import { completes, liveFixture, settle, until } from './live-double.mjs';

const link = { label: 'Open the preview', url: 'https://preview.example.test/12' };
const done = { state: 'done', title: 'Preview 12 is up', link };
const brief = 'Deploy a preview yourself before asking for a check by hand.';
const previews = (result, extra = {}) => ({ id: 'previews', name: 'Previews', actions: { preview: { label: 'Deploy previews', access: 'write', result: { label: 'Deploy a preview', ...result }, ...extra } } });
const key = 'previews.preview';

async function finished(t, result, { on = true, extra, behavior = completes } = {}) {
  const prompts = [], fixture = await liveFixture(t, { behavior: options => { prompts.push(options.prompt); return behavior(options); }, services: { connectors: [previews(result, extra)] }, project: { connectors: { previews: { enabled: true, actions: { preview: on }, settings: {} } } } });
  const { live, engine, project } = fixture;
  live.resultActions.followMs = 5;
  const run = await live.create({ projectId: project.id, input: 'Change the value' }); await settle(engine, run);
  assert.equal(run.status, 'ready', JSON.stringify(run.events));
  return { ...fixture, run, prompts, actions: live.resultActions, state: () => live.resultActions.view(run)[0]?.state };
}

test('the contract takes a result button on a write action and a short brief', () => {
  const run = async () => done;
  assert.deepEqual(describeConnector(validateConnector(previews({ run }, { brief }))).actions.map(({ result, brief }) => [result, brief]), [['Deploy a preview', brief]]);
  for (const broken of [{}, { run: 'yes' }, { run, follow: 1 }, { run, offer: true }, { run, label: '' }, { run, label: 'x'.repeat(41) }]) assert.throws(() => validateConnector(previews(broken)), /result needs/);
  assert.throws(() => validateConnector(previews({ run }, { access: 'read' })), /write action/);
  assert.throws(() => validateConnector(previews({ run }, { brief: 'x'.repeat(601) })), /brief/);
});

test('an outcome passes only its known parts, as plain text with a safe link', () => {
  assert.deepEqual(readOutcome({ ...done, title: ' Preview\n12 is up ', html: '<b>' }), done);
  assert.deepEqual(readOutcome({ state: 'running' }), { state: 'running', memo: null });
  for (const url of ['javascript:alert(1)', 'https://me:pw@example.test/', 'nowhere', 7]) assert.throws(() => readOutcome({ ...done, link: { label: 'Open', url } }), /link/);
  for (const broken of [null, true, {}, { state: 'ok' }, { state: 'done' }, { state: 'failed' }, { state: 'running', memo: 'x'.repeat(4001) }]) assert.throws(() => readOutcome(broken));
});

test('a pressed button runs once in the change folder, is followed to its end and holds back other steps', async t => {
  const calls = []; let release = false;
  const { live, engine, run, actions, state } = await finished(t, {
    run: (change, ctx) => { calls.push(['run', change.revision, ctx.workspace]); return { state: 'running', memo: { job: 'a1' } }; },
    follow: (change, memo) => { calls.push(['follow', memo.job]); return release ? done : { state: 'running', memo }; },
  });
  assert.equal(state(), 'offered'); assert.equal(calls.length, 0, 'nothing runs before the press');
  actions.act(run.id, { id: key });
  assert.throws(() => actions.act(run.id, { id: key }), /still running/);
  await until(() => calls.length > 2);
  assert.deepEqual(calls[0], ['run', run.revision, run.workspace]);
  await assert.rejects(live.followup(run.id, { input: 'More' }), /still running/);
  await assert.rejects(live.removeWorktree(run.id), /still running/);
  release = true; await until(() => state() === 'done');
  assert.deepEqual(actions.view(run), [{ id: key, connector: 'previews', plugin: 'Previews', icon: null, label: 'Deploy a preview', ...done }]);
  assert.throws(() => actions.act(run.id, { id: key }), /already done/);
  const next = await live.followup(run.id, { input: 'Change it again' }); await settle(engine, next);
  assert.deepEqual(actions.view(run), []); assert.equal(actions.view(next)[0].state, 'offered');
});

test('a failure keeps its reason and can be tried again', async t => {
  let fail = true;
  const { run, actions, state } = await finished(t, { run: () => { if (fail) throw new Error('Sign in to the service first.'); return done; } });
  actions.act(run.id, { id: key }); await until(() => state() === 'failed');
  assert.equal(actions.view(run)[0].reason, 'Sign in to the service first.');
  fail = false; actions.act(run.id, { id: key }); await until(() => state() === 'done');
});

test('files changed after the checks are never handed to a plugin', async t => {
  let ran = false;
  const { run, actions, state } = await finished(t, { run: () => { ran = true; return done; } });
  writeFileSync(join(run.workspace, 'value.txt'), 'unchecked');
  actions.act(run.id, { id: key }); await until(() => state() === 'failed');
  assert.equal(ran, false); assert.match(actions.view(run)[0].reason, /changed after the checks/);
});

test('a switch that is off hides the button, refuses the press and leaves out the brief', async t => {
  const off = await finished(t, { run: () => done }, { on: false, extra: { brief } });
  assert.deepEqual(off.actions.view(off.run), []);
  assert.throws(() => off.actions.act(off.run.id, { id: key }), /switch may be off/);
  assert.doesNotMatch(off.prompts[0], /PLUGIN RULES/); assert.match(off.prompts[0], /only when the ticket asks\./);
});

test('a brief joins the instructions and makes room for itself in the publish rule', async t => {
  const { prompts } = await finished(t, { run: () => done }, { extra: { brief } });
  assert.ok(prompts[0].includes(`- Previews: ${brief}`)); assert.match(prompts[0], /only when the ticket asks or a plugin rule below allows it\./);
});

test('a plugin can leave its button out, show what is already done, and a broken offer keeps the button', async t => {
  assert.equal((await finished(t, { run: () => done, offer: () => false })).state(), undefined);
  assert.equal((await finished(t, { run: () => done, offer: change => { assert.ok(Date.parse(change.startedAt)); return done; } })).state(), 'done');
  const working = await finished(t, { run: () => done, offer: () => ({ state: 'running', memo: 'a1' }), follow: () => done });
  await until(() => working.state() === 'done');
  assert.equal((await finished(t, { run: () => done, offer: () => { throw new Error('no network'); } })).state(), 'offered');
});

test('after a restart followed work is picked up and other work says it is unsure', async t => {
  const { live, run } = await finished(t, { run: () => done, follow: () => done });
  const fresh = () => new ResultActions(live, { followMs: 5 });
  run.resultActions = { [key]: { state: 'running', memo: { job: 'a1' } } };
  const again = fresh(); again.resume(); await until(() => again.view(run)[0].state === 'done');
  run.resultActions = { [key]: { state: 'running' } };
  const unsure = fresh(); unsure.resume(); assert.match(unsure.view(run)[0].reason, /may have gone through/);
});
