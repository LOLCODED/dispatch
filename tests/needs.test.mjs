import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { JobRunner } from '../src/jobs/runner.mjs';
import { addressOf, computers, home } from './device-double.mjs';
import { liveFixture, settle, until, workerDouble } from './live-double.mjs';
import { Needs } from '../src/needs.mjs';

const slow = { timeout: 60_000 }, ids = ['a', 'b', 'c', 'd'].map(letter => `99999999-9999-4999-8999-99999999999${letter}`);
const answers = { outcome: 'completed', sessionId: 'session-1', summary: 'Done' };

async function here(t, { behavior = async () => answers, clock, ...rest } = {}) {
  const adapter = workerDouble((...args) => behavior(...args)), setup = await liveFixture(t, { desktop: true, adapter, ...rest }), director = { workflows: [], checks: {}, latest() { return this.checks; }, async checkNow(workflow) { this.ran = workflow; } };
  const needs = new Needs({ live: setup.live, director, clock }); setup.engine.store.state.needsSince = '2020-01-01T00:00:00.000Z';
  const ask = async input => { const run = await setup.live.create({ input, kind: 'answer' }, { director: true }); return settle(setup.engine, run); };
  return { ...setup, adapter, director, needs, ask, fix: key => needs.act({ key, action: 'fix' }) };
}

test('a chat that failed is tried again in the same session, and leaves the list', async t => {
  let fail = true; const { needs, ask, fix, engine, adapter } = await here(t, { behavior: async () => fail ? { outcome: 'failed', sessionId: 'session-1', summary: 'The API was overloaded.' } : answers });
  const run = await ask('Copy the photos'), [item] = needs.broken(); assert.deepEqual([item.kind, item.title, item.fix, item.run, item.provider], ['chat', run.title, 'retry', run.id, 'codex']); assert.match(item.why, /overloaded/);
  fail = false; const { run: next } = await fix(item.key); assert.notEqual(next, run.id); await settle(engine, engine.get(next)); assert.match(adapter.calls.at(-1).prompt, /Try again from where you stopped/);
  assert.deepEqual(needs.broken(), []); await assert.rejects(fix(item.key), /already dealt with/);
});

test('a chat whose agent was signed out gets the original words, not only a request to go on', async t => {
  let signedIn = false; const setup = await here(t), { needs, ask, engine, adapter } = setup; adapter.capabilities = async () => signedIn ? { available: true, authenticated: true, version: '1' } : { available: true, authenticated: false, detail: 'Run codex login.' };
  const run = await ask('Rename the invoices'), [item] = needs.broken(); assert.deepEqual([item.fix, item.why], ['signIn', 'Run codex login.']); assert.equal(adapter.calls.length, 0);
  signedIn = true; assert.equal((await setup.fix(item.key)).run, run.id); await settle(engine, run); assert.equal(run.status, 'ready'); assert.match(adapter.calls[0].prompt, /Rename the invoices/); assert.deepEqual(needs.broken(), []);
  signedIn = false; const next = await setup.live.followup(run.id, { input: 'Now the receipts' }); await settle(engine, next); signedIn = true;
  await setup.fix(needs.broken()[0].key); await settle(engine, next); assert.match(adapter.calls.at(-1).prompt, /Now the receipts/); assert.equal(engine.runs.length, 2);
});

test('what asks a question, was opened, archived, stopped or is old is not something that broke', async t => {
  let outcome = { outcome: 'blocked', sessionId: 's', summary: 'Which folder?' }, now = Date.now(); const { needs, ask, engine } = await here(t, { behavior: async () => outcome, clock: () => now }), { state } = engine.store;
  await ask('A question'); assert.deepEqual(needs.broken(), []);
  outcome = { outcome: 'failed', sessionId: 's', summary: 'It broke.' }; const run = await ask('Something'); assert.equal(needs.broken().length, 1);
  state.board.items[run.id] = { archivedAt: '2026-01-01' }; assert.deepEqual(needs.broken(), []); delete state.board.items[run.id];
  now += 15 * 86_400_000; assert.deepEqual(needs.broken(), []); now = Date.now(); state.needsSince = new Date(now + 1000).toISOString(); assert.deepEqual(needs.broken(), []); state.needsSince = '2020-01-01T00:00:00.000Z';
  const [{ key }] = needs.broken(); await needs.act({ key, action: 'seen' }); assert.equal(state.board.items[run.id].seenRunId, run.id); assert.deepEqual(needs.broken(), []);
});

test('at a usage limit the button is another agent until the limit is over, then the same one', async t => {
  let now = Date.now(); const { needs, ask, live, engine } = await here(t, { behavior: async () => ({ outcome: 'failed', sessionId: 's', summary: 'x' }), clock: () => now }), run = await ask('Something'), retryAt = new Date(now + 3_600_000).toISOString();
  Object.assign(run, { status: 'blocked', usageLimit: { provider: 'codex', retryAt } }); live.usageRecoveryProviders = () => ['codex', 'claude'];
  assert.deepEqual([needs.broken()[0].fix, needs.broken()[0].use, needs.broken()[0].until], ['switch', 'claude', retryAt]); live.usageRecoveryProviders = () => [];
  assert.equal(needs.broken()[0].fix, undefined); await assert.rejects(needs.act({ key: needs.broken()[0].key, action: 'fix' }), /Open this/); now += 3_700_000; assert.equal(needs.broken()[0].fix, 'retry'); assert.equal(engine.runs.length, 1);
});

test('jobs of one purpose are one line, a plan can start late, and a workflow runs again', async t => {
  const { needs, ask, live, engine, director, fix } = await here(t), chat = await ask('Copy the phone'), at = new Date(Date.now() + 1000).toISOString(), job = (id, more) => ({ id, chat: chat.id, runId: chat.id, name: 'Copy the photos', state: 'failed', at, finishedAt: at, problem: 'No space left', ...more });
  live.jobs.runner = new JobRunner(join(engine.dataDir, 'jobs'), { units: false }); engine.store.state.jobs = [job(ids[0], { group: 'Copy the phone' }), job(ids[1], { group: 'Copy the phone' }), job(ids[2], { seen: true }), job(ids[3], { watch: { ref: 'chat:x' } })];
  const again = []; live.jobs.act = async (id, action) => { again.push([id, action]); };
  assert.equal(needs.broken().length, 1); const [item] = needs.broken(); assert.deepEqual([item.title, item.why, item.jobs.length], ['Copy the phone', '2 jobs failed. No space left', 2]); await fix(item.key); assert.deepEqual(again, [[ids[0], 'retry'], [ids[1], 'retry']]);
  engine.store.state.jobs = []; engine.store.state.parked = [{ id: ids[0], chat: chat.id, runId: chat.id, state: 'missed', since: at, at, steps: [{ name: 'Check the files', on: true }] }];
  const [plan] = needs.broken(); assert.deepEqual([plan.kind, plan.title, plan.fix], ['plan', 'Check the files', 'start']); const { run } = await fix(plan.key); assert.match(engine.get(run).input, /Check the files/); await settle(engine, engine.get(run)); assert.deepEqual(needs.broken(), []);
  director.workflows = [{ source: 'check', id: 'w1', title: 'Morning check' }]; const { workflowKey } = await import('../src/workflow-definition.mjs'); director.checks = { [workflowKey(director.workflows[0])]: { id: 7, at: Date.now(), message: 'Needs attention · Claude is signed out', attention: 1, run: null } };
  const [check] = needs.broken(); assert.deepEqual([check.title, check.why, check.fix], ['Morning check', 'Claude is signed out', 'run']); await fix(check.key); assert.equal(director.ran.id, 'w1');
  await needs.act({ key: check.key, action: 'seen' }); assert.deepEqual(needs.broken(), []);
});

test('what broke on the Mac shows on the PC and is tried again there, once, also when the answer gets lost', slow, async t => {
  const { PC, Mac, connect, trouble, asleep } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); Mac.engine.store.state.needsSince = '2020-01-01T00:00:00.000Z';
  const chat = await Mac.ask('Copy the photos'); Mac.engine.store.state.runs.find(run => run.id === chat.id).status = 'interrupted';
  const there = async () => (await PC.devices()).servers[0].needs?.broken ?? [], [item] = await PC.until(async () => { const list = await there(); return list.length && list; }, 'the PC sees it'); assert.deepEqual([item.title, item.profile, item.why], [chat.title, home, 'dispatch stopped while it was working.']);
  const settleIt = id => PC.call('/api/needs', { id, action: 'fix', items: [{ key: item.key, origin: addressOf('Mac'), profile: item.profile }] }), before = Mac.engine.runs.length;
  asleep.add('Mac'); const [off] = (await settleIt(ids[0])).body.results; assert.ok(off.problem); assert.equal(Mac.engine.runs.length, before); asleep.delete('Mac'); await PC.until(async () => (await PC.devices()).servers[0].online, 'the Mac is back');
  let lost = 0; trouble.Mac = async (path, next, options) => { const result = await next(); if (options.method === 'POST' && path.endsWith('api/needs') && !lost++) throw new Error('connection lost'); return result; };
  const { results: [done] } = (await settleIt(ids[1])).body; assert.deepEqual([done.ok, done.problem], [true, undefined]); assert.equal(Mac.engine.runs.length, before + 1); assert.equal(lost, 2);
  await PC.until(async () => !(await there()).length, 'it leaves the list'); assert.equal((await PC.call('/api/needs', { id: 'x', action: 'fix', items: [] })).status, 400);
});

test('a device that only lets this one read or run chats tells nothing of what broke and changes nothing', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac', [home, 'read', 'run']); Mac.engine.store.state.needsSince = '2020-01-01T00:00:00.000Z';
  const chat = await Mac.ask('Copy the photos'); chat.status = 'interrupted'; await until(() => true); await PC.until(async () => (await PC.devices()).servers[0].online, 'connected'); assert.equal((await PC.devices()).servers[0].needs, undefined);
  const { results: [{ problem }] } = (await PC.call('/api/needs', { id: ids[0], action: 'fix', items: [{ key: `chat:${chat.id}`, origin: addressOf('Mac') }] })).body; assert.ok(problem); assert.equal(Mac.engine.runs.length, 1);
});
