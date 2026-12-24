import assert from 'node:assert/strict';
import test from 'node:test';
import { helperExecution } from '../src/agent-helpers.mjs';
import { liveFixture, settle, waitsForAbort, workerDouble } from './live-double.mjs';

const helperModels = [{ provider: 'claude', model: 'opus', displayName: 'Opus' }, { provider: 'claude', model: 'fable', displayName: 'Fable' }, { provider: 'codex', model: 'gpt-5', displayName: 'GPT-5' }, { provider: 'codex', model: 'gpt-5-mini', displayName: 'GPT-5 mini' }].map(model => ({ ...model, defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }));
const answer = result => JSON.parse(result.content[0].text);

async function pair(t, { owner, helper, ...options }) {
  const claude = { ...workerDouble(helper), contract: { tools: 'mcp', readOnlyTools: true, writableRoots: true } }, codex = { ...workerDouble(owner), contract: { tools: 'mcp', writableRoots: true } };
  const fixture = await liveFixture(t, { adapter: codex, services: { adapters: { codex, claude } }, ...options });
  fixture.live.providers.setEnabled('claude', true);
  const run = await settle(fixture.engine, await fixture.live.create({ projectId: fixture.project.id, input: 'Change the value' }));
  return { ...fixture, run, claude, codex, steps: (await fixture.live.steps.read(run.id, { limit: 500 })).steps };
}

test('a model is found by the name people use, and a wrong one lists what there is', () => {
  assert.deepEqual(helperExecution({ provider: 'claude', model: 'Fable' }, helperModels), { provider: 'claude', model: 'fable', effort: 'high' });
  assert.equal(helperExecution({ provider: 'codex', model: 'gpt 5' }, helperModels).model, 'gpt-5');
  assert.equal(helperExecution({ provider: 'codex', model: 'mini' }, helperModels).model, 'gpt-5-mini');
  assert.deepEqual(helperExecution({ provider: 'codex' }, helperModels), { provider: 'codex', model: null, effort: null });
  assert.throws(() => helperExecution({ provider: 'claude', model: 'gpt' }, helperModels), /No model matches.*opus, fable/);
});

test('an agent hands a part to another provider and reads its report, in the same workspace and with the same access', async t => {
  let started, during, reports, brief;
  const { run, claude, steps } = await pair(t, {
    owner: async options => {
      brief = options.prompt;
      started = answer(await options.tools.call('dispatch_agent', { action: 'start', agents: [{ provider: 'claude', title: 'Write the value', prompt: 'Write it.' }] }));
      reports = answer(await options.tools.call('dispatch_agent', { action: 'wait' }));
      return { outcome: 'completed', sessionId: 'session-1', summary: 'Updated' };
    },
    helper: async options => {
      during = { workspace: options.workspace, tools: options.tools, subagents: options.subagents, prompt: options.prompt };
      options.onSession('helper', 'claude-fable-5-2');
      options.onEvent('message', 'Writing it.');
      options.onTool({ id: 'w', name: 'Write', phase: 'started', input: { file_path: 'value.txt' } });
      (await import('node:fs')).writeFileSync(`${options.workspace}/value.txt`, 'changed');
      options.onTool({ id: 'w', name: 'Write', phase: 'completed', output: 'ok' });
      return { outcome: 'completed', sessionId: 'helper', summary: 'Wrote it.' };
    },
  });
  assert.equal(run.status, 'ready');
  assert.match(brief, /another provider for a part \(here: Claude Code\), use dispatch_agent/);
  assert.equal(during.workspace, run.workspace); assert.equal(during.tools, undefined); assert.equal(during.subagents, false);
  assert.match(during.prompt, /YOUR PART:\nWrite it\./);
  assert.equal(claude.calls.length, 1);
  assert.deepEqual(reports.agents, [{ id: started.started[0].id, title: 'Write the value', status: 'completed', report: 'Wrote it.' }]);
  assert.deepEqual(run.subagents.map(({ title, status, provider, model, toolCount }) => [title, status, provider, model, toolCount]), [['Write the value', 'completed', 'claude', 'claude-fable-5-2', 1]]);
  assert.deepEqual(steps.filter(step => step.parentId === started.started[0].id).map(step => step.kind), ['agent.message', 'tool.call', 'tool.result']);
});

test('a helper still at work when the turn ends is stopped, and a failed one says why', async t => {
  const { run } = await pair(t, {
    owner: async options => {
      await options.tools.call('dispatch_agent', { action: 'start', agents: [{ provider: 'claude', title: 'Wait forever', prompt: 'Wait.' }] });
      return { outcome: 'completed', sessionId: 'session-1', summary: 'Updated' };
    }, helper: waitsForAbort });
  assert.equal(run.subagents[0].status, 'stopped');
  const failed = await pair(t, {
    owner: async options => {
      await options.tools.call('dispatch_agent', { action: 'start', agents: [{ provider: 'claude', title: 'Break', prompt: 'Break.' }] });
      return { outcome: 'completed', sessionId: 'session-1', summary: JSON.stringify(answer(await options.tools.call('dispatch_agent', { action: 'wait' }))) };
    }, helper: async () => { throw new Error('No network.'); } });
  assert.equal(failed.run.subagents[0].status, 'failed');
  assert.match(failed.run.summary, /No network\./);
});

test('the tool is there only with a second provider and with subagents on', async t => {
  const { live, run } = await pair(t, { owner: async () => ({ outcome: 'completed', sessionId: 'session-1', summary: 'Updated' }), helper: waitsForAbort });
  const offered = () => live.offeredTools(run).has('dispatch_agent');
  assert.equal(offered(), true);
  live.setSubagents(false); assert.equal(offered(), false);
  live.setSubagents(true); live.providers.setEnabled('claude', false); assert.equal(offered(), false);
});
