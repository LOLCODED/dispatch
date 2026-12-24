import test from 'node:test';
import assert from 'node:assert/strict';
import { countWork, inWorkOrder, workItems } from '../web/lib/work-list.mjs';
import { effortChoices, modelFor } from '../web/lib/effort.mjs';
import { modelChoice } from '../src/execution.mjs';
import { named, prune } from '../src/session-layout.mjs';

const entry = (key, state, at = 1) => ({ key, state, title: key, latest: state === 'todo' ? null : { id: `run-${key}`, project: { name: 'shop' }, finishedAt: new Date(at).toISOString() }, createdAt: new Date(at).toISOString() });
const empty = { decision: [], active: [], reviewing: [], queued: [], review: [], awaiting: [], todo: [], completed: [], archived: [] };
const row = (key, extra) => ({ key, title: key, repositories: ['shop'], href: `/shared/${key}`, home: 'chats', entry: entry(key, 'review'), ...extra });

test('Work is one list: what needs you first, then what runs, is saved and is done, on every device', () => {
  const view = { ...empty, decision: [entry('ask', 'decision')], active: [entry('run', 'active')], todo: [entry('later', 'todo')], completed: [entry('old', 'completed'), entry('moved', 'completed')], archived: [entry('gone', 'archived')] };
  const rows = [...['ask', 'run', 'old', 'gone'].map(key => row(key)), row('moved', { device: 'Shed', working: true })];
  const items = workItems({ view, brief: { decisions: view.decision }, rows, saved: [{ origin: 'https://shed', name: 'Shed', tasks: [{ id: 't', title: 'Sounds:', request: 'Sounds:\n- Add them\n\nLand first.', createdAt: new Date(5).toISOString() }] }] });
  assert.deepEqual(countWork(items), { needs: 1, working: 2, saved: 2, done: 1, archived: 1 });
  assert.deepEqual(inWorkOrder(items).map(item => item.group), ['needs', 'working', 'working', 'saved', 'saved', 'done', 'archived']);
  assert.equal(items.filter(item => item.key === 'moved').length, 1); const saved = items.find(item => item.saved); assert.deepEqual([saved.device, saved.title, saved.note], ['Shed', 'Sounds', 'Add them · Land first.']);
});

test('effort is offered without a named model, and the strongest mode is apart from the steps', () => {
  const models = [{ provider: 'claude', model: 'haiku', supportedReasoningEfforts: [] }, { provider: 'claude', model: 'opus', supportedReasoningEfforts: ['low', 'high', 'ultracode'].map(reasoningEffort => ({ reasoningEffort })) }];
  const model = modelFor(models, { provider: 'claude', model: null }), { stops, boost } = effortChoices(model);
  assert.deepEqual(stops.map(stop => stop.label), ['Default', 'Low', 'High']); assert.equal(boost.value, 'ultracode');
  assert.deepEqual(modelChoice({ provider: 'claude', model: null, effort: 'high' }, models), { provider: 'claude', model: null, effort: 'high' });
  assert.throws(() => modelChoice({ provider: 'claude', model: null, effort: 'huge' }, models), /this provider supports/);
  assert.equal(modelFor(models, { provider: 'codex', model: null }), null);
});

test('tabs get names of their own that stay when a terminal ends', () => {
  const sessions = { a: { project: 'shop' }, b: { project: 'shop' }, c: { name: 'Home' } };
  const groups = named([{ tree: { a: 'a', b: 'c' }, focus: 'a' }, { tree: 'b', focus: 'b' }], id => sessions[id]);
  assert.deepEqual(groups.map(group => group.name), ['shop', 'shop 2']);
  assert.deepEqual(prune(groups, id => id !== 'a')[0], { tree: 'c', focus: 'c', name: 'shop' });
});
