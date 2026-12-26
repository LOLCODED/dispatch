import assert from 'node:assert/strict';
import test from 'node:test';
import { latestRun } from '../src/conversations.mjs';
import { liveFixture, settle } from './live-double.mjs';
import { subChat, subChatSummary } from '../web/lib/sub-chats.mjs';
import { workRows } from '../web/lib/timeline.mjs';

const helped = async ({ onTool }) => {
  onTool({ id: 'a1', name: 'Agent', phase: 'started', input: { description: 'Find the port', prompt: 'Which port is used?' } });
  onTool({ phase: 'said', parentId: 'a1', text: 'Looking.' });
  onTool({ id: 'g1', name: 'Grep', phase: 'started', input: { pattern: 'port' }, parentId: 'a1' });
  onTool({ id: 'g1', name: 'Grep', phase: 'completed', output: 'none', isError: true, parentId: 'a1' });
  onTool({ phase: 'said', parentId: 'a1', text: 'It is 4317.' });
  onTool({ id: 'a1', name: 'Agent', phase: 'completed', output: 'raw report' });
};

test('a sub-chat keeps what it was asked, said and did, apart from the main chat', async t => {
  const { live, engine, project } = await liveFixture(t, { behavior: helped });
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Change the value' })), { steps } = await live.steps.read(run.id, { limit: 500 });
  const { task, parts } = subChat(steps, 'a1');
  assert.equal(task, 'Which port is used?');
  assert.deepEqual(parts.map(part => part.text ?? part.steps.map(step => [step.name, step.failed])), ['Looking.', [['Grep', true]], 'It is 4317.']);
  assert.deepEqual(run.subagents.map(({ title, status, toolCount }) => [title, status, toolCount]), [['Find the port', 'completed', 1]]);
  assert.ok(!workRows(steps).some(step => ['Agent', 'Grep'].includes(step.name)), 'the main chat lists only its own work');
  assert.ok(!run.events.some(event => event.kind === 'message' && event.message.includes('4317')));
});

test('a helper started in the background is recorded as working, without a step for each status', async t => {
  let during;
  const { live, engine, project } = await liveFixture(t, { behavior: async ({ onTool }) => {
    onTool({ id: 'a1', name: 'Agent', phase: 'started', input: { description: 'Find the port' } });
    onTool({ id: 'a1', name: 'Agent', phase: 'status', agentStatus: 'running' });
    onTool({ id: 'a1', name: 'Agent', phase: 'completed', output: 'launched' });
    during = engine.runs[0].subagents[0].status;
    onTool({ id: 'a1', name: 'Agent', phase: 'status', agentStatus: 'completed' });
  } });
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Change the value' })), { steps } = await live.steps.read(run.id, { limit: 500 });
  assert.equal(during, 'running');
  assert.equal(run.subagents[0].status, 'completed');
  assert.equal(steps.filter(step => step.callId === 'a1').length, 2);
});

test('subagents are on until they are turned off, and agents hear when to use them', async t => {
  const { live } = await liveFixture(t);
  assert.equal(live.subagents, true);
  assert.match(live.delegation({ execution: { provider: 'claude' } }), /Use subagents when/);
  assert.equal(live.delegation({ execution: { provider: 'cursor' } }), '');
  live.setSubagents(false);
  assert.equal(live.subagents, false);
  assert.equal(live.delegation({ execution: { provider: 'claude' } }), '');
});

test('a Claude turn without a folder limit hears about its own Chrome and artifacts, and Codex how to ask for a step', async t => {
  const { live } = await liveFixture(t), brief = (provider, access) => /dispatch_show with save/.test(live.delegation({ access, execution: { provider } }));
  live.engine.desktop = true;
  assert.deepEqual([brief('claude', 'full'), brief('claude', 'auto'), brief('claude', 'home'), brief('codex', 'full')], [true, true, false, false]);
  const steps = access => /escalated permissions/.test(live.delegation({ access, execution: { provider: 'codex' } }));
  assert.deepEqual(['ask', 'auto', 'full', 'home'].map(steps), [true, true, false, false]);
});

test('every turn of a chat leads to its latest one', () => {
  const runs = [{ id: 'c' }, { id: 'b', supersededBy: 'c' }, { id: 'a', supersededBy: 'b' }];
  assert.equal(latestRun(runs, runs[2]).id, 'c');
});

test('finished sub-chats fold into one line, and one that went wrong is named', () => {
  const agents = (...states) => states.map((status, id) => ({ id, status })), read = (...states) => { const { live, text, troubles } = subChatSummary(agents(...states)); return [live, text, troubles.map(agent => agent.id)]; };
  assert.deepEqual(read('completed', 'completed'), [false, '2 sub-chats, all done', []]);
  assert.deepEqual(read('completed', 'waiting'), [true, '1 of 2 sub-chats done', []]);
  assert.deepEqual(read('failed', 'completed', 'stopped', 'unknown'), [false, '1 of 4 sub-chats done', [0, 3]]);
});
