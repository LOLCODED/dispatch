import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeArgs, claudeStream } from '../src/claude.mjs';
import { recordEnvironment } from '../src/agent-environment.mjs';
import { chatAccess, chatSandbox, mayRequestWorktrees, requiresReadOnly } from '../src/chat-access.mjs';
import { SensitiveWrites } from '../src/sensitive-writes.mjs';
import { toolLabel } from '../src/tool-label.mjs';
import { fullEnvironment, loadShellEnvironment, parseEnvironment } from '../src/shell-environment.mjs';
import { createServer } from '../src/server.mjs';
import { Readable } from 'node:stream';
import { liveFixture, settle } from './live-double.mjs';

const owner = { director: true, conversational: true, ownerAccess: true };
const replies = (options = {}) => ({ sessionId: 'chat', outcome: 'completed', summary: 'Done', ...options });
async function chatFixture(t, behavior = () => replies(), options = {}) {
  const setup = await liveFixture(t, { desktop: true, behavior, ...options });
  setup.adapter.contract = { sessions: true, writableRoots: true, permissionPrompts: 'tool', questions: 'tool', readOnlyTools: true };
  return setup;
}

test('a chat the owner typed uses the chosen access, and its follow-ups keep it', async t => {
  const { live, engine, adapter } = await chatFixture(t);
  const run = await live.create({ input: 'List the running containers', kind: 'answer', access: 'full' }, owner);
  await settle(engine, run);
  const next = await live.followup(run.id, { input: 'And the stopped ones?' });
  await settle(engine, next);
  assert.equal(next.status, 'ready', next.events.at(-1).message);
  for (const call of adapter.calls) { assert.equal(call.readOnly, undefined); assert.equal(call.fullAccess, true); assert.equal(call.interactive, true); }
  assert.match(adapter.calls[0].prompt, /plugins and commands this chat can reach/);
  assert.match(next.events.at(-1).message, /Nothing was checked or committed/);
  assert.equal(next.agentEnvironment.access, 'full');
});

test('chats stay read-only without the owner’s grant, when asked to, and when saved by an older version', async t => {
  const { live, engine, adapter } = await chatFixture(t);
  const cases = [
    [{ input: 'Why did it fail?', kind: 'answer' }, { director: true }],
    [{ input: 'Why did it fail?', kind: 'answer' }, { ...owner, ownerAccess: false }],
    [{ input: 'Look into the failure but do not change anything', kind: 'answer' }, owner],
  ];
  for (const [input, options] of cases) { const run = await live.create({ ...input, access: 'full' }, options); await settle(engine, run); assert.equal(run.readOnly, true); }
  const legacy = engine.runs[0]; delete legacy.readOnly; delete legacy.ownerAccess;
  const next = await live.followup(legacy.id, { input: 'Go on' });
  await settle(engine, next);
  assert.equal(adapter.calls.length, 4);
  assert.ok(adapter.calls.every(call => call.readOnly === true && call.fullAccess === undefined));
});

test('a read-only message limits its own turn and never asks for worktrees', () => {
  for (const text of ['Read only: check the logs', 'please keep this read-only', 'Look at it without editing any files', "don't touch anything yet"]) assert.equal(requiresReadOnly(text), true, text);
  for (const text of ['Why is this file read-only?', 'Do not change the port, only the host', 'Fix it']) assert.equal(requiresReadOnly(text), false, text);
  assert.deepEqual(chatAccess(true, 'Fix it'), { ownerAccess: true, readOnly: false });
  assert.deepEqual(chatAccess(undefined, 'Fix it'), { readOnly: true });
  assert.equal(mayRequestWorktrees({ kind: 'answer', discover: true, ...chatAccess(true, 'do not change anything') }), false);
  assert.equal(mayRequestWorktrees({ kind: 'answer', discover: true }), true);
});

test('the chat route grants access only to a typed request, not to read-only or ticket-queue requests', async t => {
  const { live, engine } = await chatFixture(t);
  const server = createServer(engine, { desktop: { resources: '.', token: 'test' } });
  t.after(() => server.stopDesktop?.());
  const granted = [];
  t.mock.method(live, 'create', async (_input, options) => { granted.push(options.ownerAccess); return { id: 'x', kind: 'answer' }; });
  const post = body => new Promise(resolve => {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: '/api/director/messages', headers: { host: '127.0.0.1:4321', authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64'), 'content-type': 'application/json' } });
    server.emit('request', req, { socket: { localPort: 4321 }, setHeader() {}, writeHead(status) { this.statusCode = status; return this; }, end: text => resolve(text) });
  });
  await post({ kind: 'auto', input: 'Why is it slow?' }); await post({ kind: 'answer', input: 'Why is it slow?' }); await post({ kind: 'change', input: 'Fix it', connectionId: 'queue-1' });
  assert.deepEqual(granted, [true, false, false]);
});

test('a CLI without a sandbox stays read-only until full access is chosen', async t => {
  const { live, engine, adapter } = await chatFixture(t);
  adapter.contract = { ...adapter.contract, sandbox: false };
  for (const access of ['home', 'full']) await settle(engine, await live.create({ input: `Check ${access}`, kind: 'answer', access }, owner));
  assert.deepEqual(adapter.calls.map(call => Boolean(call.readOnly)), [true, false]);
});

test('sandboxed chats read saved checkouts but cannot write them', async t => {
  const { live, engine, adapter, project } = await chatFixture(t);
  await settle(engine, await live.create({ input: 'Compare the settings', kind: 'answer', access: 'worktrees' }, owner));
  const [call] = adapter.calls;
  assert.deepEqual(call.protectedRoots, [project.repositoryPath]);
  assert.ok(call.reads.allowRead.includes(project.repositoryPath)); assert.ok(!call.writableRoots.some(root => root.startsWith(project.repositoryPath)));
  assert.deepEqual(chatSandbox({ fullAccess: true, writableRoots: [] }, ['/repo']), { fullAccess: true, writableRoots: [] });
  const args = claudeArgs({ sessionId: 's', writableRoots: ['/w'], protectedRoots: ['/repo'] }), settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.deepEqual(settings.permissions, { deny: ['Edit(//repo/**)'] }); assert.deepEqual(settings.sandbox.filesystem.denyWrite, ['/repo']);
  assert.deepEqual(args.slice(args.indexOf('--add-dir') + 1, args.indexOf('--add-dir') + 3), ['/w', '/repo']);
});

test('a chat that edits a saved checkout directly says so', async t => {
  const { live, engine, repo } = await chatFixture(t, () => { writeFileSync(join(repo, 'value.txt'), 'edited in place'); return replies(); }, { project: { name: 'Service' } });
  const run = await live.create({ input: 'Tidy up', kind: 'answer', access: 'full' }, owner);
  await settle(engine, run);
  assert.equal(run.status, 'ready');
  assert.match(run.events.at(-1).message, /changed directly in Service; dispatch did not check or commit/);
});

test('a writable chat can move its work into checked worktrees', async t => {
  const { live, engine, project } = await chatFixture(t, async (options, turn) => {
    if (turn === 1) assert.equal((await options.tools.call('dispatch_worktrees', { paths: [project.repositoryPath] })).isError, false);
    else writeFileSync(join(options.workspace, 'value.txt'), 'changed');
    return replies();
  });
  const run = await live.create({ input: 'Something is off with the value', kind: 'answer', access: 'worktrees' }, owner);
  await settle(engine, run);
  assert.equal(run.status, 'ready', run.events.at(-1).message); assert.equal(run.kind, 'change'); assert.ok(run.headSha);
});

function boardConnector(calls) {
  const tool = name => ({ description: name, inputSchema: { type: 'object' }, run: (args, ctx) => { calls.push([name, args, ctx.settings]); return { ok: true }; } });
  return { id: 'desk', name: 'Desk', settings: { team: { queue: true, type: 'string', label: 'Team' } }, actions: {
    read: { access: 'read', label: 'Read', tools: { find: tool('find') }, hooks: { 'workflow.scan': async () => [], 'ticket.detect': () => null, 'ticket.read': async () => null } },
    write: { access: 'write', label: 'Write', tools: { move: tool('move') } },
  } };
}

test('a chat without a repository reads through its only connection, and asks for none when several differ', async t => {
  const calls = [], offered = [];
  const { live, engine, project } = await chatFixture(t, async options => {
    const names = options.tools.list.map(tool => tool.name).filter(name => name.startsWith('desk_'));
    offered.push(names);
    if (names.length) await options.tools.call('desk_find', { id: 1 });
    return replies();
  });
  live.registry.add(boardConnector(calls));
  live.connectors.setGlobal('desk', { enabled: true, actions: { write: true } });
  project.connectors.desk = { enabled: true, settings: { team: 'One' } };
  const ask = async (input, options = owner) => settle(engine, await live.create({ input, kind: 'answer', access: 'full' }, options));
  await ask('What is in the sprint?');
  await ask('Investigate an alert', { director: true });
  await live.settingsRegistry.set('connectors.desk.queue', { team: 'Two' });
  await ask('What is in the sprint now?');
  assert.deepEqual(offered, [['desk_find'], [], []]);
  assert.deepEqual(calls, [['find', { id: 1 }, { team: 'One' }]]);
});

function approvals(answers) {
  const asked = [], live = { toolApprovals: [], setToolApprovals: tools => { live.toolApprovals = tools; }, interactions: { request: async (_run, details) => { asked.push(details.questions[0].question); return { answers: { tool: { answers: [answers.shift()] } } }; } } };
  return { asked, live, writes: new SensitiveWrites(live) };
}

test('plugin tools ask once, always or never, one question at a time', async () => {
  const run = { workspace: '/w', access: 'home', project: {} }, ping = { tool_name: 'mcp__plugin_desk_api__ping', input: { id: 1 } };
  const { asked, live, writes } = approvals(['Allow once', 'Deny', 'Always in this profile']);
  assert.equal((await writes.call(run, ping)).behavior, 'allow'); assert.equal((await writes.call(run, ping)).behavior, 'deny');
  const together = await Promise.all([writes.call(run, ping), writes.call(run, ping)]);
  assert.deepEqual(together.map(item => item.behavior), ['allow', 'allow']);
  assert.equal(asked.length, 3); assert.match(asked[0], /ping from plugin desk api/); assert.deepEqual(live.toolApprovals, [ping.tool_name]);
  assert.equal((await writes.call(run, { tool_name: 'Read', input: { file_path: '/etc/hosts' } })).behavior, 'deny');
  assert.equal(asked.length, 3); assert.equal(toolLabel('Skill'), 'Skill');
});

test('a failed question does not block the next request', async () => {
  const { live, writes } = approvals([]);
  live.interactions.request = async () => { throw new Error('Decision cancelled.'); };
  await assert.rejects(writes.call({ workspace: '/w' }, { tool_name: 'Skill', input: {} }));
  live.toolApprovals = ['Skill'];
  const run = { workspace: '/w' };
  await assert.rejects(writes.call(run, { tool_name: 'Other', input: {} }));
  assert.equal((await writes.call(run, { tool_name: 'Skill', input: {} })).behavior, 'allow');
});

test('always-allowed tools are a setting that can be reviewed and cleared', async t => {
  const { live } = await liveFixture(t);
  live.setToolApprovals(['mcp__a__b', 'mcp__a__b']);
  assert.deepEqual(live.settingsRegistry.get('access.toolApprovals'), ['mcp__a__b']);
  await assert.rejects(live.settingsRegistry.set('access.toolApprovals', [1]), /tool names/);
  assert.deepEqual((await live.settingsRegistry.set('access.toolApprovals', '[]')).value, []);
});

test('the CLI’s plugins, servers, problems and refusals are recorded for the chat', () => {
  const run = {}, stream = claudeStream({ sessionId: 's', onEnvironment: update => recordEnvironment(run, update, text => text.replace('secret', '***')) });
  stream.consume({ type: 'system', subtype: 'init', session_id: 's', plugins: [{ name: 'desk', path: '/p' }, { name: 'internal', path: 'builtin' }], mcp_servers: [{ name: 'dispatch', status: 'connected' }, { name: 'api', status: 'failed' }], plugin_errors: [{ plugin: 'desk', message: 'secret missing' }] });
  stream.consume({ type: 'result', subtype: 'success', permission_denials: [{ tool_name: 'Bash' }, { tool_name: 'Bash' }] });
  recordEnvironment(run, { access: 'full', servers: [{ name: 'api', status: 'connected' }] });
  assert.deepEqual(run.agentEnvironment, { access: 'full', plugins: ['desk'], servers: [{ name: 'api', status: 'connected' }], problems: ['desk: *** missing'], refused: ['Bash'] });
});

test('full access inherits the owner’s environment without dispatch’s own or billing variables', async t => {
  const env = fullEnvironment({ PATH: '/usr/bin:/bin', SSH_AUTH_SOCK: '/live', DISPATCH_TOKEN: 'x', PORT: '1', npm_config_x: '1', ANTHROPIC_API_KEY: 'k' }, { PATH: '/opt/bin:/usr/bin', SSH_AUTH_SOCK: '/stale', AZURE_CONFIG_DIR: '/az', OPENAI_API_KEY: 'k' });
  assert.deepEqual(env, { PATH: '/opt/bin:/usr/bin:/bin', SSH_AUTH_SOCK: '/live', AZURE_CONFIG_DIR: '/az' });
  assert.deepEqual(parseEnvironment('Welcome!\nA=1\n__dispatch_environment__B=2\0C=x=y\nz\0not a variable\0'), { B: '2', C: 'x=y\nz' });
  t.after(() => loadShellEnvironment({ shell: '/bin/sh', execute: async (_shell, _args, { onStdout }) => { onStdout('__dispatch_environment__'); return { exitCode: 0 }; } }));
  await loadShellEnvironment({ shell: '/bin/sh', execute: async (_shell, _args, { onStdout }) => { onStdout('__dispatch_environment__FROM_SHELL=yes\0'); return { exitCode: 0 }; } });
  assert.equal(fullEnvironment({}).FROM_SHELL, 'yes');
  await loadShellEnvironment({ shell: '/missing', execute: async () => { throw new Error('missing'); } });
  assert.equal(fullEnvironment({}).FROM_SHELL, 'yes');
});
