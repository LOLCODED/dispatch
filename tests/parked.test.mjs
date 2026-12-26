import assert from 'node:assert/strict';
import test from 'node:test';
import { busyMs, graceMs, laterBrief, laterTool, localTime, startMessage } from '../src/parked.mjs';
import { toolSet } from '../src/dispatch-tools.mjs';
import { liveFixture, settle } from './live-double.mjs';

const steps = [{ name: 'Set up the mirror', password: true }, { name: 'Copy everything over', note: 'About 80 minutes' }, { name: 'Erase the old drive', leave: true }];
const minute = 60_000, inOneHour = () => localTime(new Date(Date.now() + 60 * minute));

async function setup(t, options) {
  const fixture = await liveFixture(t, options), { live, engine, project } = fixture;
  live.parked.ready = true;
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Upgrade the server', kind: 'change' }));
  const offer = (more = {}) => live.parked.call(run, { at: inOneHour(), reason: 'You are out then.', steps, ...more });
  const act = (action, more) => live.parked.act(live.parked.items.at(-1).id, { action, ...more });
  const plan = () => live.parked.items.at(-1), due = (late = 0) => new Date(Date.parse(plan().at) + late);
  return { ...fixture, run, offer, act, plan, due, parked: live.parked };
}

test('an offer starts nothing; parked work starts by itself in the same chat, with only the ticked steps', async t => {
  const { engine, run, offer, act, plan, due, parked } = await setup(t);
  offer();
  assert.equal(plan().state, 'offered'); assert.deepEqual(plan().steps.map(step => step.on), [true, true, false]);
  await parked.tick(due(minute)); assert.equal(engine.runs.length, 1);
  await act('park');
  await parked.tick(due(-minute)); assert.equal(engine.runs.length, 1);
  await parked.tick(due(minute));
  assert.equal(engine.runs.length, 2); assert.equal(engine.runs[0].previousRunId, run.id); assert.equal(plan().state, 'started');
  assert.match(engine.runs[0].input, /1\. Set up the mirror \(needs/); assert.match(engine.runs[0].input, /Leave these alone:\n- Erase the old drive/);
  await parked.tick(due(2 * minute)); assert.equal(engine.runs.length, 2);
  await settle(engine, engine.runs[0]);
  assert.equal(parked.list()[0].latestRunId, engine.runs[0].id);
});

test('work that could not start on time asks, a reminder comes late', async t => {
  const { engine, offer, act, plan, due, parked } = await setup(t);
  offer(); await act('park'); await parked.tick(due(graceMs + minute));
  assert.equal(plan().state, 'missed'); assert.equal(engine.runs.length, 1);
  await act('remind', { at: new Date(Date.now() + minute).toISOString() }); await parked.tick(due(busyMs * 40));
  assert.equal(plan().state, 'due'); assert.equal(plan().moved, 1); assert.equal(engine.runs.length, 1);
  const { runId } = await act('start', { steps: [1] });
  assert.equal(engine.runs[0].id, runId); assert.equal(parked.items.length, 0); await settle(engine, engine.runs[0]);
});

test('a busy chat is waited for, but not for hours', async t => {
  const { run, offer, act, plan, due, parked } = await setup(t);
  offer(); await act('park'); const { status } = run; run.status = 'implementing';
  await parked.tick(due(minute)); assert.equal(plan().state, 'waiting');
  await parked.tick(due(graceMs + minute)); assert.equal(plan().state, 'waiting');
  await parked.tick(due(busyMs + minute)); assert.equal(plan().state, 'missed'); run.status = status;
});

test('paused workflows hold parked work too, and it says so', async t => {
  const { engine, offer, act, plan, due, parked } = await setup(t);
  offer(); await act('park'); engine.store.state.directorPaused = true;
  await parked.tick(due(minute)); assert.equal(engine.runs.length, 1); assert.equal(plan().state, 'waiting');
  await parked.tick(due(graceMs + minute)); assert.equal(plan().state, 'missed'); assert.equal(plan().held, true);
});

test('a start that is refused says why and is not tried again', async t => {
  const { live, offer, act, plan, due, parked } = await setup(t); let tries = 0;
  live.followup = async () => { tries++; throw new Error('Workspace branch has changed'); };
  offer(); await act('park'); await parked.tick(due(minute)); await parked.tick(due(2 * minute));
  assert.equal(plan().state, 'stuck'); assert.match(plan().problem, /branch has changed/); assert.equal(tries, 1);
});

test('one step can run early, and the plan keeps its time', async t => {
  const { engine, offer, act, plan, parked } = await setup(t);
  offer(); const { at } = plan(); await act('step', { steps: [0] });
  assert.match(engine.runs[0].input, /only this step.*Set up the mirror/); assert.equal(plan().at, at);
  await settle(engine, engine.runs[0]);
  assert.equal(parked.list()[0].state, 'offered'); assert.match(startMessage(plan().steps, { alone: true }), /mirror.*started earlier/);
  await assert.rejects(act('step', { steps: [0] }), /has not started/);
});

test('a new offer leaves the plan alone until it is accepted, and lapses when the talk goes on', async t => {
  const { engine, live, run, offer, act, parked } = await setup(t);
  offer(); await act('park'); offer({ asked: true });
  assert.deepEqual(parked.list().map(item => item.state), ['waiting', 'offered']);
  const next = await live.followup(run.id, { input: 'Something else' }); await settle(engine, next);
  await parked.tick(); assert.deepEqual(parked.items.map(item => item.state), ['waiting']);
  parked.call(next, { at: inOneHour(), reason: 'Later.', steps, asked: true }); await act('park');
  assert.deepEqual(parked.items.map(item => item.state), ['waiting']); assert.match(laterBrief(parked.planFor(next)), /parked until/);
});

test('a no is remembered in the chat, and two in a row stop the offers', async t => {
  const { live, offer, act } = await setup(t);
  offer(); await act('decline'); assert.throws(() => offer(), /already said no/);
  offer({ asked: true }); assert.equal((await act('decline')).quiet, true);
  assert.equal(live.settingsRegistry.get('desktop.offerLater'), 'never');
  assert.throws(() => offer(), /turned these offers off/); offer({ asked: true });
});

test('a plan without a sound time or step is refused', async t => {
  const { offer, act } = await setup(t);
  for (const at of ['Sunday', '2020-01-01T09:00', '2099-01-01T09:00', undefined]) assert.throws(() => offer({ at }), /date and time|passed|two years/);
  for (const bad of [[], [{}], undefined]) assert.throws(() => offer({ steps: bad }), /step/);
  offer(); await assert.rejects(act('park', { steps: [] }), /at least one/); await assert.rejects(act('park', { steps: [9] }), /from this plan/);
});

test('the tool is there only when asked for', () => {
  assert.ok(toolSet({ later: true }).includes(laterTool)); assert.ok(!toolSet({}).includes(laterTool));
});

test('ticked steps decide what the turn may do, not a phrase in them', async t => {
  const { live, engine, project } = await liveFixture(t, { desktop: true }); live.parked.ready = true;
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Don’t change anything tonight', kind: 'answer' }, { ownerAccess: true, director: true }));
  assert.equal(run.readOnly, true);
  live.parked.call(run, { at: inOneHour(), reason: 'Later.', steps: [{ name: 'Check the logs without changing files' }] });
  await live.parked.act(live.parked.items[0].id, { action: 'start' });
  assert.equal(engine.runs[0].readOnly, false); await settle(engine, engine.runs[0]);
});
