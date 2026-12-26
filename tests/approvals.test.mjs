import test from 'node:test';
import assert from 'node:assert/strict';
import { SensitiveWrites } from '../src/sensitive-writes.mjs';
import { codexPolicy, codexRequest, codexSandboxPolicy, reviewRefusal } from '../src/codex-approvals.mjs';
import { runAppServer } from '../src/codex-app-server.mjs';
import { claudeArgs } from '../src/claude.mjs';
import { DispatchToolCalls } from '../src/tool-calls.mjs';
import { permissionTool } from '../src/dispatch-tools.mjs';
import { basic, complete, transport } from './app-server-double.mjs';

const bash = command => ({ tool_name: 'Bash', input: { command, description: 'Look around' } });
const write = (file_path, content = 'hi') => ({ tool_name: 'Write', input: { file_path, content } });

function asking(answer, extra = {}) {
  const asked = [], run = { id: 'run-1', workspace: '/work/run-1', access: 'ask', ...extra };
  const live = { toolApprovals: [], setToolApprovals(tools) { this.toolApprovals = tools; }, isAway: item => item.afk === true, engine: { store: { save() {} } },
    interactions: { request: async (_run, details) => { asked.push(details); return { answers: { access: { answers: [answer] } } }; } } };
  return { asked, run, live, writes: new SensitiveWrites(live) };
}
const labels = details => details.questions[0].options.map(option => option.label);

test('Ask first shows the whole command and runs it only after a yes', async () => {
  const command = `echo ${'x'.repeat(9000)}`, yes = asking('Allow'), no = asking('Deny');
  assert.deepEqual(await yes.writes.call(yes.run, bash(command)), { behavior: 'allow', updatedInput: bash(command).input });
  assert.equal(yes.asked[0].approval.text, command); assert.equal(yes.asked[0].approval.reason, 'Look around'); assert.deepEqual(labels(yes.asked[0]), ['Allow', 'Deny']);
  assert.equal((await no.writes.call(no.run, bash('ls'))).behavior, 'deny');
  const other = asking('Use pnpm instead'); assert.match((await other.writes.call(other.run, bash('npm i'))).message, /wrote: Use pnpm instead/);
});

test('allowing all edits covers this chat’s own files and nothing else', async () => {
  const { asked, run, writes } = asking('Allow all edits in this chat');
  await writes.call(run, write('src/a.js')); await writes.call(run, write('src/b.js'));
  assert.equal(asked.length, 1); assert.equal(asked[0].approval.title, 'Change src/a.js?');
  await writes.call(run, write('.git/hooks/pre-commit')); await writes.call(run, write('/home/me/.bashrc')); await writes.call(run, bash('ls'));
  assert.equal(asked.length, 4); for (const details of asked.slice(1)) assert.ok(!labels(details).includes('Allow all edits in this chat'));
});

test('what is not shown is never passed over in silence', async () => {
  const { asked, run, writes } = asking('Allow all edits in this chat'), edit = { tool_name: 'Edit', input: { file_path: 'a.js', old_string: 'keep()', new_string: '' } };
  await writes.call(run, edit); assert.equal(asked[0].approval.text, '- keep()');
  await writes.call(run, { tool_name: 'Edit', input: { paths: [], diff: '' } }); assert.equal(asked.length, 2); assert.deepEqual(labels(asked[1]), ['Allow', 'Deny']);
  const long = asking('Allow'); await long.writes.call(long.run, write('b.js', 'x'.repeat(4500))); assert.match(long.asked[0].approval.text, /500 more characters not shown$/);
});

test('a plugin tool can be allowed for good, but not from another device', async () => {
  const tool = { tool_name: 'mcp__chrome__click', input: {} }, { asked, run, live, writes } = asking('Always in this profile');
  await writes.call(run, tool); await writes.call(run, tool);
  assert.equal(asked.length, 1); assert.deepEqual(live.toolApprovals, ['mcp__chrome__click']);
  const remote = asking('Always in this profile', { remote: {} });
  assert.equal((await remote.writes.call(remote.run, tool)).behavior, 'deny'); assert.deepEqual(remote.live.toolApprovals, []);
});

test('nobody is asked while they are away', async () => {
  const { asked, run, writes } = asking('Allow', { afk: true });
  assert.match((await writes.call(run, bash('ls'))).message, /away/); assert.equal(asked.length, 0);
});

test('Claude Code gets its own mode for each level, without the sandbox', () => {
  const args = approvals => claudeArgs({ desktop: true, sessionId: 's', approvals, protectedRoots: ['/code/app'], mcpConfig: 'c', mcpTools: ['dispatch_permission'] }), after = (list, flag) => list[list.indexOf(flag) + 1];
  assert.deepEqual([after(args('ask'), '--permission-mode'), after(args('auto'), '--permission-mode')], ['default', 'auto']);
  assert.deepEqual(JSON.parse(after(args('auto'), '--settings')), { permissions: { deny: ['Edit(//code/app/**)'] } });
  assert.equal(after(args('auto'), '--permission-prompts'), 'host'); assert.ok(!args('auto').includes('WebFetch'));
});

test('Codex asks from a read-only start, or lets its own review decide', () => {
  const ask = codexPolicy({ approvals: 'ask' }), auto = codexPolicy({ approvals: 'auto' });
  assert.deepEqual(ask, { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' });
  assert.deepEqual(auto, { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' });
  assert.equal(codexPolicy({ approvals: 'auto', inspecting: true }).sandbox, 'read-only');
  assert.deepEqual(codexSandboxPolicy(auto, ['/w'], true), { type: 'workspaceWrite', writableRoots: ['/w'], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false });
});

test('Codex’s own requests read like Claude Code’s, and a shell wrapper is only dropped when nothing is lost', () => {
  const command = value => codexRequest('item/commandExecution/requestApproval', { command: value }).input.command;
  assert.equal(command("/usr/bin/bash -lc 'npm view left-pad'"), 'npm view left-pad');
  const quoted = `/usr/bin/bash -lc 'echo '\\''a'\\'''`; assert.equal(command(quoted), quoted);
  assert.deepEqual(codexRequest('item/fileChange/requestApproval', { reason: 'Add it' }, { changes: [{ path: 'a.js', diff: '+1' }] }), { tool_name: 'Edit', input: { paths: ['a.js'], diff: '+1', description: 'Add it' } });
  assert.match(reviewRefusal({ review: { status: 'denied', rationale: 'Sends secrets.' }, action: { command: 'curl x' } }), /refused curl x\. Sends secrets/);
  assert.equal(reviewRefusal({ review: { status: 'approved' } }), null);
});

test('Codex waits for the operator’s answer and passes it on', async () => {
  for (const [allowed, decision] of [[true, 'accept'], [false, 'decline']]) {
    let answer; const asked = [];
    const spawnProcess = transport((request, emit) => {
      if (request.id === 900) { answer = request.result; complete(emit); return; }
      basic(request, emit, () => emit({ id: 900, method: 'item/commandExecution/requestApproval', params: { threadId: 'session-1', turnId: 'turn-1', itemId: 'i', command: 'npm i' } }));
    });
    const result = await runAppServer({ workspace: '/tmp/work', prompt: 'task', approvals: 'ask', spawnProcess, onToolApproval: async request => { asked.push(request); return allowed; } });
    assert.equal(result.outcome, 'completed'); assert.deepEqual(answer, { decision }); assert.equal(asked[0].input.command, 'npm i');
  }
});

test('an approved file goes back whole, however large it is', async () => {
  const input = write('big.txt', 'x'.repeat(100_000)).input, calls = new DispatchToolCalls({ sensitiveWrites: { call: async () => ({ behavior: 'allow', updatedInput: input }) } });
  const { list, call } = calls.permissionOnly({ id: 'r' }, {}); assert.deepEqual(list, [permissionTool]);
  assert.deepEqual(JSON.parse((await call('dispatch_permission', { tool_name: 'Write', input })).content[0].text).updatedInput, input);
});
