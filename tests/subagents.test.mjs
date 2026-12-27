import assert from 'node:assert/strict';
import test from 'node:test';
import { finishSubagents, observeSubagent } from '../src/subagents.mjs';

test('a subagent keeps its provider and the model it really uses', () => {
  const run = { execution: { provider: 'claude' } }, observe = event => observeSubagent(run, event, String);
  observe({ id: 'a', name: 'Agent', phase: 'started', input: { description: 'Look', model: 'fable' } });
  observe({ id: 'b', name: 'Agent', phase: 'started', input: { description: 'Check', provider: 'codex', model: 'gpt-5', effort: 'high' } });
  observe({ id: 'a', name: 'Agent', phase: 'status', model: 'claude-fable-5-2' });
  assert.deepEqual(run.subagents.map(({ provider, model, effort, status }) => [provider, model, effort, status]), [['claude', 'claude-fable-5-2', undefined, 'running'], ['codex', 'gpt-5', 'high', 'running']]);
});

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
  assert.deepEqual(run.subagents, [{ id: 'child', title: 'Check layout', at: run.subagents[0].at, status: 'running', tool: 'Read', toolCount: 1 }]);
  observe({ ...start, phase: 'completed', agentStatus: 'stopped', output: 'hidden' });
  assert.equal(run.subagents[0].status, 'stopped');
  observe({ ...start, agentStatus: 'running' });
  assert.equal(run.subagents[0].status, 'running');
  observe({ ...start, phase: 'completed', agentStatus: 'completed' });
  observe({ id: 'other', name: 'Task', phase: 'started', input: { run_in_background: true } });
  observe({ id: 'other', name: 'Task', phase: 'completed' });
  assert.equal(run.subagents[1].status, 'running');
  observe({ id: 'late', name: 'Agent', phase: 'started', input: {} });
  observe({ id: 'late', name: 'Agent', phase: 'status', agentStatus: 'running' });
  observe({ id: 'late', name: 'Agent', phase: 'completed', output: 'launched' });
  assert.equal(run.subagents[2].status, 'running');
  observe({ id: 'late', name: 'Agent', phase: 'status', agentStatus: 'completed' });
  finishSubagents(run);
  assert.deepEqual(run.subagents.map(agent => agent.status), ['completed', 'unknown', 'completed']);
  assert.doesNotMatch(JSON.stringify(run), /hidden/);
});
