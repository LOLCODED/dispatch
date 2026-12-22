import assert from 'node:assert/strict';
import test from 'node:test';
import { finishSubagents, observeSubagent } from '../src/subagents.mjs';

test('the conversation projects only provider-reported delegation and brief child activity', () => {
  const run = {};
  const observe = event => observeSubagent(run, event, String);
  observe({ id: 'a', name: 'command', phase: 'started' });
  observe({ id: 'b', name: 'Agent', server: 'external', phase: 'started' });
  assert.equal(run.subagents, undefined);
  const start = { id: 'child', name: 'Agent', phase: 'started', input: { description: 'Check layout', prompt: 'hidden' } };
  observe(start);
  observe(start);
  observe({ parentId: 'child', id: 'file', name: 'Read', phase: 'started', input: { path: 'hidden' } });
  observe({ parentId: 'child', id: 'file', name: 'Read', phase: 'completed', output: 'hidden' });
  assert.deepEqual(run.subagents, [{ id: 'child', title: 'Check layout', status: 'running', tool: 'Read', toolCount: 1 }]);
  observe({ ...start, phase: 'completed', agentStatus: 'stopped', output: 'hidden' });
  assert.equal(run.subagents[0].status, 'stopped');
  observe({ ...start, agentStatus: 'running' });
  assert.equal(run.subagents[0].status, 'running');
  observe({ ...start, phase: 'completed', agentStatus: 'completed' });
  observe({ id: 'other', name: 'Task', phase: 'started', input: { run_in_background: true } });
  observe({ id: 'other', name: 'Task', phase: 'completed' });
  assert.equal(run.subagents[1].status, 'running');
  finishSubagents(run);
  assert.deepEqual(run.subagents.map(agent => agent.status), ['completed', 'unknown']);
  assert.doesNotMatch(JSON.stringify(run), /hidden/);
});
