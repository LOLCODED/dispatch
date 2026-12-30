import test from 'node:test';
import assert from 'node:assert/strict';
import { browserTools, dispatchTools, toolNames, toolSchemaCharacters, toolSet, toolsByName } from '../src/dispatch-tools.mjs';
import { DispatchToolCalls } from '../src/tool-calls.mjs';
import { browserApps } from '../src/linked-repositories.mjs';

test('toolSet is the single gate: nothing attaches unless asked, and schema cost stays bounded', () => {
  assert.deepEqual(toolSet(), []);
  assert.deepEqual(toolNames(toolSet({ question: true })), ['dispatch_question']);
  assert.deepEqual(toolNames(toolSet({ question: true, memory: true })), ['dispatch_question', 'dispatch_memory']);
  assert.equal(toolSet({ browser: true }).length, browserTools.length);
  assert.ok(toolSchemaCharacters(toolSet({ question: true, memory: true, browser: true })) < 6000, 'full tool set schema stays under 6,000 characters');
  assert.ok(toolSchemaCharacters(browserTools) < 4000);
  assert.deepEqual(toolsByName(['dispatch_memory', 'nope']).map(tool => tool.name), ['dispatch_memory']);
  assert.ok(Object.values(dispatchTools).every(tool => tool.inputSchema.additionalProperties === false));
});

test('DispatchToolCalls gates by contract and project settings and records correlated steps', async () => {
  const steps = [];
  const live = { steps: { append: (run, step) => { steps.push(step); return { id: 'step' }; } }, interactions: { request: async (run, details) => ({ answers: { [details.questions[0].id]: { answers: ['Small'] } } }) }, memoryTool: () => ({ rules: [] }) };
  const calls = new DispatchToolCalls(live);
  const run = { project: { memory: true, browser: { enabled: true } } };
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'native' })), ['dispatch_memory']);
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'tool' })), ['dispatch_question', 'dispatch_memory']);
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'tool', readOnlyTools: true }, { readOnly: true })), []);
  assert.deepEqual(toolNames(calls.tools({ project: { memory: false } }, { questions: 'native' })), []);
  live.browserCall = async () => ({ content: [{ type: 'text', text: 'ok' }] });
  assert.equal(calls.tools(run, { questions: 'native', readOnlyTools: true }, { readOnly: true }).length, browserTools.length);
  const tools = calls.tools(run, { questions: 'tool' });
  const answered = await calls.call(run, 'dispatch_question', { questions: [{ question: 'Scope?', options: [{ label: 'Small' }] }] }, { tools });
  assert.deepEqual(JSON.parse(answered.content[0].text), { 'question-1': 'Small' }); assert.equal(answered.isError, false);
  assert.deepEqual(steps.map(step => step.kind), ['tool.call', 'tool.result']); assert.equal(steps[0].callId, steps[1].callId); assert.equal(steps[0].server, 'dispatch');
  const unknown = await calls.call(run, 'dispatch_nothing', {}, { tools });
  assert.equal(unknown.isError, true); assert.match(unknown.content[0].text, /Unknown dispatch tool/);
  const huge = await calls.call(run, 'dispatch_memory', { action: 'remember', text: 'x'.repeat(20000) }, { tools });
  assert.equal(huge.isError, true); assert.match(huge.content[0].text, /too large/);
});

test('DispatchToolCalls adds the repository’s connector tools and routes their calls with the run workspace', async () => {
  const seen = [];
  const connectors = { agentTools: (project, { readOnly }) => [{ name: 'box_list', kind: 'connector', description: 'List.', inputSchema: { type: 'object' } }, ...(readOnly ? [] : [{ name: 'box_reset', kind: 'connector', description: 'Reset.', inputSchema: { type: 'object' } }])], callTool: async (project, name, args, options) => { seen.push([name, args, options]); return { ok: true }; } };
  const calls = new DispatchToolCalls({ connectors, memoryTool: () => ({}) });
  const run = { kind: 'change', workspace: '/w', project: { memory: false } };
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'native' })), ['box_list', 'box_reset']);
  assert.deepEqual(toolNames(calls.tools({ ...run, kind: 'answer' }, { questions: 'native' })), ['box_list']);
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'native' }, { readOnly: true })), []);
  assert.deepEqual(toolNames(calls.tools(run, { questions: 'native', readOnlyTools: true }, { readOnly: true })), ['box_list']);
  const tools = calls.tools(run, { questions: 'native' });
  assert.deepEqual(JSON.parse((await calls.call(run, 'box_reset', { all: true }, { tools })).content[0].text), { ok: true });
  assert.deepEqual(seen, [['box_reset', { all: true }, { signal: undefined, workspace: '/w', readOnly: false }]]);
});

test('a linked repository with the browser on brings the browser tools to a task whose primary has it off', () => {
  const calls = new DispatchToolCalls({ browserCall: async () => ({ content: [] }) });
  const off = { project: { memory: false, browser: { enabled: false } }, linked: [{ name: 'Web App', project: { browser: { enabled: false } } }] };
  assert.deepEqual(calls.tools(off, { questions: 'native' }), []);
  const on = { ...off, linked: [...off.linked, { name: 'Portal', project: { browser: { enabled: true } } }] };
  const names = toolNames(calls.tools(on, { questions: 'native' }));
  assert.ok(browserTools.every(tool => names.includes(tool.name))); assert.ok(names.includes('dispatch_browser_review'));
  assert.deepEqual(browserApps(on), ['app:portal/']);
  assert.deepEqual(browserApps({ ...on, project: { browser: { enabled: true } } }), ['app:/', 'app:portal/']);
});

test('a chat without a repository gets the browser once it may use the whole computer', () => {
  const access = { value: 'full' }, calls = new DispatchToolCalls({ browserCall: async () => ({ content: [] }), runAccess: () => access.value });
  const chat = { projectId: null, project: { memory: false } }, offered = run => toolNames(calls.tools(run, { questions: 'native' })).includes('dispatch_browser_navigate');
  assert.equal(offered(chat), true); assert.equal(offered({ ...chat, projectId: 'home', scratch: true }), true);
  assert.equal(offered({ ...chat, projectId: 'shop' }), false);
  access.value = 'ask'; assert.equal(offered(chat), false);
});
