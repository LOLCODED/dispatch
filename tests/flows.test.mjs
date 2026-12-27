import assert from 'node:assert/strict';
import test from 'node:test';
import { flowAmount, flowMatches, flowsFrom, inSection, shownSteps } from '../web/lib/flows.mjs';

const now = Date.UTC(2026, 11, 27, 12), ago = minutes => new Date(now - minutes * 60_000).toISOString();
const job = (id, fields) => ({ id, name: id, chat: 'c', device: 'desk', chatTitle: 'Storage', at: ago(60), state: 'running', ...fields });
const plan = (id, fields) => ({ id, state: 'waiting', device: 'desk', chatTitle: 'Storage', at: ago(-60), steps: [{ name: 'Check it' }], ...fields });
const flows = (jobs, plans) => flowsFrom(jobs, plans, now);

test('a job, the one after it and the plan that waits for both are one flow', () => {
  const [flow, ...rest] = flows([job('swap', { state: 'waiting', after: 'find', at: ago(50) }), job('find', { progress: { done: 1, total: 2 }, minutesLeft: 27 })], [plan('p', { after: ['find', 'swap'] })]);
  assert.equal(rest.length, 0);
  assert.deepEqual([flow.title, flow.section, flow.jobs.map(item => item.id), flow.plans.length], ['Storage', 'now', ['find', 'swap'], 1]);
  assert.deepEqual(flowAmount(flow), { text: 'Step 1 of 3, about 27 min left', share: 1 / 6 });
});

test('jobs of one purpose are together, but not with the same name in another chat or on another device', () => {
  const group = 'Copy', found = flows([job('a', { group }), job('b', { group }), job('c', { group, chat: 'd' }), job('e', { group, device: 'shed' })]);
  assert.deepEqual(found.map(flow => [flow.title, flow.jobs.length]), [['Copy', 2], ['c', 1], ['e', 1]]);
  assert.equal(flowAmount(found[0]).text, '0 of 2 done');
});

test('each flow is in one place: trouble, then what goes on, then what comes', () => {
  const found = flows([job('bad', { state: 'failed', finishedAt: ago(1) }), job('seen', { state: 'failed', seen: true, finishedAt: ago(1) }), job('slow', { minutesLeft: 90 }), job('soon', { minutesLeft: 5 }), job('open')],
    [plan('late', { at: ago(-120) }), plan('early'), plan('due', { state: 'due' }), plan('works', { state: 'started', run: { status: 'implementing' } }), plan('broke', { state: 'started', run: { status: 'failed' } }), plan('offer', { state: 'offered' })]);
  const ids = section => inSection(found, section).map(flow => flow.id);
  assert.deepEqual(ids('needs'), ['bad', 'due', 'broke']); assert.deepEqual(ids('now'), ['soon', 'slow', 'open', 'works']);
  assert.deepEqual(ids('next'), ['early', 'late']); assert.deepEqual(ids('done'), ['seen']);
});

test('old finished jobs do not come back with a purpose that is used again', () => {
  const [flow] = flows([job('old', { group: 'Copy', state: 'done', finishedAt: ago(3000) }), job('new', { group: 'Copy' })]);
  assert.deepEqual(flow.jobs.map(item => item.id), ['new']);
});

test('a long flow opens on what still matters, in the order it happens', () => {
  const jobs = Array.from({ length: 200 }, (_, index) => job(`j${index}`, { state: index < 100 ? 'done' : index === 150 ? 'failed' : 'waiting' }));
  assert.deepEqual(shownSteps(jobs, { first: 3 }).map(item => item.id), ['j100', 'j101', 'j150']);
  assert.equal(shownSteps(jobs, { first: 3, all: true }).length, 200);
});

test('a search finds a flow by its steps, chat and device', () => {
  const [flow] = flows([job('Find songs')], [plan('p', { after: ['Find songs'] })]);
  assert.deepEqual(['songs', 'storage', 'desk', 'check it', 'nothing'].map(query => flowMatches(flow, query)), [true, true, true, true, false]);
});
