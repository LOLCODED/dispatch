import test from 'node:test';
import assert from 'node:assert/strict';
import { canPause, pausedByOwner, pausesAgent } from '../web/lib/pause.mjs';

const run = { id: 'a', status: 'implementing', sessionId: 's' }, entry = { state: 'active', latest: run, item: {} };

test('only the working turn of a chat with a session can be paused', () => {
  assert.equal(canPause(run, entry), true);
  assert.equal(canPause({ ...run, sessionId: null }, entry), false);
  assert.equal(canPause({ ...run, interactions: [{ status: 'pending' }] }, entry), false);
  assert.equal(canPause(run, { ...entry, latest: { id: 'b' } }), false);
  assert.equal(canPause(run, undefined), false);
  for (const status of ['queued', 'publishing', 'landing', 'ready', 'cancelled']) assert.equal(canPause({ ...run, status }, entry), false, status);
});

test('a chat counts as paused by its owner until a newer turn starts', () => {
  const run = { id: 'a', status: 'cancelled', sessionId: 's' }, paused = { state: 'paused', latest: run, item: { pause: { runId: 'a', stoppedTurn: true } } };
  assert.equal(pausedByOwner(run, paused), true);
  assert.equal(pausedByOwner({ ...run, status: 'implementing' }, paused), false);
  assert.equal(pausedByOwner({ ...run, supersededBy: 'b' }, paused), false);
  assert.equal(pausedByOwner(run, { ...paused, item: { pause: { runId: 'a', stoppedTurn: false } } }), false);
});

test('Escape pauses only when nothing else uses it', () => {
  const escape = (more = {}, inside = null) => ({ key: 'Escape', target: { closest: () => inside }, ...more });
  assert.equal(pausesAgent(escape()), true);
  assert.equal(pausesAgent(escape({}, {})), false);
  for (const more of [{ defaultPrevented: true }, { isComposing: true }, { repeat: true }, { ctrlKey: true }, { key: 'Enter' }]) assert.equal(pausesAgent(escape(more)), false);
});
