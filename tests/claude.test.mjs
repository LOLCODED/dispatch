import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ClaudeAdapter, claudeArgs, claudeMcpConfig, claudeUsage } from '../src/claude.mjs';

const session = '11111111-2222-4333-8444-555555555555';
const encode = events => events.map(event => JSON.stringify(event)).join('\n') + '\n';
const init = { type: 'system', subtype: 'init', session_id: session, model: 'claude-test' };
const done = (result = 'Done ✓', extra = {}) => ({ type: 'result', subtype: 'success', is_error: false, result, session_id: session, usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 20, output_tokens: 7 }, ...extra });
function adapter(output, result = {}, inspect = () => {}) {
  return new ClaudeAdapter({ execute: async (command, args, options) => {
    inspect(args, options);
    const created = args.includes('--session-id') ? args[args.indexOf('--session-id') + 1] : session;
    const bytes = Buffer.from(output.replaceAll(session, created)); for (let i = 0; i < bytes.length; i += 5) options.onStdout?.(bytes.subarray(i, i + 5));
    return { exitCode: 0, output: '', ...result };
  } });
}

test('Claude args keep owner turns in the sandbox and review turns away from mutating tools', () => {
  const auto = claudeArgs({ sessionId: session, execution: { model: 'opus', effort: 'high' }, mcpConfig: '/tmp/mcp.json', mcpTools: ['dispatch_question', 'dispatch_memory'] });
  assert.deepEqual(auto.slice(auto.indexOf('--session-id'), auto.indexOf('--session-id') + 2), ['--session-id', session]);
  assert.equal(auto[auto.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.equal(auto[auto.indexOf('--permission-prompts') + 1], 'none');
  assert.deepEqual(JSON.parse(auto[auto.indexOf('--settings') + 1]).sandbox, { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true });
  assert.ok(!auto.includes('Bash') && auto.includes('AskUserQuestion') && auto.includes('Agent'));
  for (const tool of ['EnterPlanMode', 'ExitPlanMode', 'ListAgents', 'SendMessage']) assert.ok(auto.includes(tool), tool);
  const delegating = claudeArgs({ sessionId: session, subagents: true });
  for (const tool of ['Agent', 'Task', 'ListAgents', 'SendMessage']) assert.ok(!delegating.includes(tool), tool);
  assert.ok(delegating.includes('AskUserQuestion') && delegating.includes('EnterPlanMode'));
  assert.deepEqual(auto.slice(auto.indexOf('--model'), auto.indexOf('--model') + 4), ['--model', 'opus', '--effort', 'high']);
  assert.deepEqual(auto.slice(auto.indexOf('--allowedTools'), auto.indexOf('--allowedTools') + 4), ['--allowedTools', 'mcp__dispatch__dispatch_question', 'mcp__dispatch__dispatch_memory', '--mcp-config']);
  assert.ok(!auto.includes('--add-dir'));
  const granted = claudeArgs({ sessionId: session, mcpConfig: '/tmp/mcp.json', writableRoots: ['/home/me/code/todo-app'] });
  assert.deepEqual(JSON.parse(granted[granted.indexOf('--settings') + 1]).sandbox.filesystem, { allowWrite: ['/home/me/code/todo-app'] });
  const confined = claudeArgs({ sessionId: session, mcpConfig: '/tmp/mcp.json', writableRoots: ['/tmp'], reads: { denyRead: ['/home/me'], allowRead: ['/home/me/.dispatch/w1'] } });
  assert.deepEqual(JSON.parse(confined[confined.indexOf('--settings') + 1]).sandbox.filesystem, { allowWrite: ['/tmp'], denyRead: ['/home/me'], allowRead: ['/home/me/.dispatch/w1'] });
  assert.deepEqual(granted.slice(granted.indexOf('--add-dir'), granted.indexOf('--add-dir') + 2), ['--add-dir', '/home/me/code/todo-app']);
  assert.ok(!claudeArgs({ sessionId: session, readOnly: true, writableRoots: ['/home/me/code/todo-app'] }).includes('--add-dir'));
  const full = claudeArgs({ sessionId: session, mcpConfig: '/tmp/mcp.json', fullAccess: true, writableRoots: ['/home/me'] });
  assert.equal(full[full.indexOf('--permission-mode') + 1], 'bypassPermissions'); assert.ok(!full.includes('--settings') && !full.includes('--add-dir'));
  const fullReview = claudeArgs({ sessionId: session, readOnly: true, fullAccess: true });
  assert.equal(fullReview[fullReview.indexOf('--permission-mode') + 1], 'dontAsk');
  const review = claudeArgs({ sessionId: session, resume: true, readOnly: true });
  assert.equal(review[review.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.deepEqual(review.slice(review.indexOf('--resume'), review.indexOf('--resume') + 2), ['--resume', session]);
  for (const tool of ['Bash', 'Edit', 'Write', 'NotebookEdit']) assert.ok(review.indexOf(tool) > review.indexOf('--disallowedTools'));
  assert.ok(!review.includes('--settings') && !review.includes('mcp__dispatch__dispatch_question'));
});

test('Claude Code’s own Chrome and artifacts come along in the desktop app, except behind a folder limit', async () => {
  const own = async (options, providerEnv) => {
    let seen; await adapter(encode([init, done()]), {}, (args, { env }) => { seen = [args.includes('--chrome'), env.CLAUDE_CODE_ARTIFACT]; }).run({ workspace: '/tmp', prompt: 'go', desktop: true, ...options }, providerEnv); return seen;
  };
  for (const options of [{ fullAccess: true }, { approvals: 'auto' }, { approvals: 'ask' }]) assert.deepEqual(await own(options), [true, '1']);
  for (const [options, providerEnv] of [[{}], [{ fullAccess: true, readOnly: true }], [{ fullAccess: true, desktop: false }], [{ fullAccess: true }, { ANTHROPIC_BASE_URL: 'http://localhost:11434' }]]) assert.deepEqual(await own(options, providerEnv), [false, undefined]);
});

test('Claude usage counts cache writes and reads as input and keeps missing fields unknown', () => {
  assert.deepEqual(claudeUsage({ input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 20, output_tokens: 7 }), { input_tokens: 35, cached_input_tokens: 20, output_tokens: 7 });
  assert.deepEqual(claudeUsage({ output_tokens: 3 }), { input_tokens: null, cached_input_tokens: 0, output_tokens: 3 });
  assert.equal(claudeUsage(undefined), null);
});

test('A background subagent works until its task ends, and other background commands are not subagents', async () => {
  const task = (subtype, fields) => ({ type: 'system', subtype, task_id: 't1', ...fields }), seen = [];
  await adapter(encode([init,
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { description: 'Look around' } }] } },
    task('task_started', { task_type: 'local_agent', tool_use_id: 'a1', is_backgrounded: true }),
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', content: 'Async agent launched successfully.' }] } },
    task('task_started', { task_id: 'b1', task_type: 'local_bash', tool_use_id: 'c1', is_backgrounded: true }),
    task('task_notification', { task_id: 'b1', tool_use_id: 'c1', status: 'completed' }),
    task('task_progress', { tool_use_id: 'a1' }),
    task('task_updated', { patch: { status: 'killed' } }),
    done()])).run({ workspace: '/tmp', prompt: 'go', onTool: event => seen.push([event.phase, event.id, event.agentStatus ?? event.status]) });
  assert.deepEqual(seen, [['started', 'a1', undefined], ['status', 'a1', 'running'], ['completed', 'a1', undefined], ['background', 'c1', 'running'], ['background', 'c1', 'completed'], ['status', 'a1', 'stopped']]);
});

test('Claude stream reports session, progress, tools, browser images and provider usage', async () => {
  const events = [], progress = [], browser = [], sessions = [], limits = [];
  const stream = encode([init,
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.4, resetsAt: 1790783400 } } } },
    { type: 'stream_event', event: { type: 'message_start' } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Thinking ✓' } } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Working' }, { type: 'tool_use', id: 't0', name: 'mcp__claude-in-chrome__computer', input: { action: 'left_click', coordinate: [40, 60] } }, { type: 'tool_use', id: 't1', name: 'mcp__playwright__browser_take_screenshot', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'captured' }] }] } },
    done('Finished', { permission_denials: [{ tool_name: 'WebFetch' }] })]);
  const result = await adapter(stream).run({ workspace: '/tmp', prompt: 'literal $(text)', onEvent: (kind, message) => events.push([kind, message]), onProgress: value => progress.push(value), onBrowser: value => browser.push(value), onSession: id => sessions.push(id), onLimits: value => limits.push(value) });
  assert.equal(result.outcome, 'completed'); assert.equal(result.summary, 'Finished');
  assert.deepEqual(limits.map(value => value.windows), [[{ label: '5-hour', usedPercent: 40, resetsAt: '2026-09-30T15:50:00.000Z' }]]); assert.match(result.sessionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(result.usage, { input_tokens: 35, cached_input_tokens: 20, output_tokens: 7 });
  assert.deepEqual(sessions, [result.sessionId]);
  assert.ok(progress.includes('Thinking ✓'));
  assert.deepEqual(browser.map(item => item.phase), ['started', 'started', 'completed']); assert.deepEqual(browser[0].pointer, { x: 40, y: 60, action: 'left_click' }); assert.equal(browser[1].pointer, null); assert.deepEqual(browser[2].images, [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }]);
  assert.ok(events.some(([kind, message]) => kind === 'tool' && message.includes('captured')));
  assert.ok(events.some(([kind, message]) => kind === 'tool' && message.includes('WebFetch')));
});

test('Claude passes images from any other tool result to the tool step, and browser images only to the browser', async () => {
  const tools = [], browser = [];
  const stream = encode([init,
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/tmp/scratchpad/shot.png' } }, { type: 'tool_use', id: 'b1', name: 'mcp__playwright__browser_take_screenshot', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] }, { type: 'tool_result', tool_use_id: 'b1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } }] }] } },
    done()]);
  await adapter(stream).run({ workspace: '/tmp', prompt: 'x', onTool: event => tools.push(event), onBrowser: value => browser.push(value) });
  const completed = tools.filter(event => event.phase === 'completed');
  assert.deepEqual(completed.map(event => [event.name, event.images]), [['Read', [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }]], ['mcp__playwright__browser_take_screenshot', []]]);
  assert.deepEqual(browser.at(-1).images, [{ type: 'image', mimeType: 'image/jpeg', data: 'BBBB' }]);
});

test('Claude tags a subagent\'s tools with the call that started it and keeps its text out of the summary', async () => {
  const tools = [], events = [];
  const stream = encode([init,
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { description: 'Find the config', prompt: 'look' } }] } },
    { type: 'assistant', parent_tool_use_id: 'a1', message: { content: [{ type: 'text', text: 'Searching the repo' }, { type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'port' } }] } },
    { type: 'user', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_result', tool_use_id: 'g1', content: 'config.json' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', content: 'It is in config.json' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Found it' }] } },
    done('Found it')]);
  const result = await adapter(stream).run({ workspace: '/tmp', prompt: 'x', onTool: event => tools.push(event), onEvent: (kind, text) => events.push([kind, text]) });
  assert.deepEqual(tools.map(event => [event.name, event.phase, event.parentId ?? null]), [['Agent', 'started', null], [undefined, 'said', 'a1'], ['Grep', 'started', 'a1'], ['Grep', 'completed', 'a1'], ['Agent', 'completed', null]]);
  assert.deepEqual(events.filter(([kind]) => kind === 'message').map(([, text]) => text), ['Found it']);
  assert.deepEqual(events.filter(([kind]) => kind === 'tool').map(([, text]) => text.split(' ')[0]), ['Agent', '↳', '↳', 'Agent']);
  assert.equal(result.summary, 'Found it');
});

test('only a full-access Claude turn sees the desktop session, so desktop apps can open', async () => {
  const envs = [], saved = process.env.DISPLAY;
  process.env.DISPLAY = ':7';
  try {
    for (const fullAccess of [true, false]) await adapter(encode([init, done()]), {}, (args, options) => envs.push(options.env)).run({ workspace: '/tmp', prompt: 'x', fullAccess });
  } finally { if (saved === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = saved; }
  assert.equal(envs[0].DISPLAY, ':7'); assert.equal(envs[1].DISPLAY, undefined);
});

test('Claude resumes the exact session and fails closed on mismatches, errors and missing results', async () => {
  const resumed = await adapter(encode([init, done()]), {}, args => assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), ['--resume', session])).run({ sessionId: session, prompt: 'x', onSession: id => assert.equal(id, session) });
  assert.equal(resumed.outcome, 'completed'); assert.equal(resumed.sessionId, session);
  for (const [name, output, result] of [
    ['mismatched session', encode([{ ...init, session_id: 'other' }, done()]), {}],
    ['error result', encode([init, done('Failed', { is_error: true, subtype: 'error_during_execution' })]), {}],
    ['missing result', encode([init]), {}],
    ['malformed line', `${JSON.stringify(init)}\n{broken\n${JSON.stringify(done())}\n`, {}],
    ['non-zero exit', encode([init, done()]), { exitCode: 1 }],
    ['timeout', encode([init]), { timedOut: true }],
  ]) assert.equal((await adapter(output, result).run({ sessionId: session, prompt: 'x' })).outcome, 'failed', name);
  assert.equal((await adapter('', { cancelled: true, exitCode: null }).run({ sessionId: session, prompt: 'x' })).outcome, 'cancelled');
  assert.equal((await adapter(encode([init, done('DISPATCH_BLOCKED: Which policy?')])).run({ sessionId: session, prompt: 'x' })).outcome, 'blocked');
});

test('a Claude usage rejection is distinct from a warning, another session or cancellation', async () => {
  const rejection = { type: 'rate_limit_event', session_id: session, rate_limit_info: { status: 'rejected', resetsAt: 1790783400 } };
  const limit = await adapter(encode([init, rejection, done('Limit reached')])).run({ sessionId: session, prompt: 'x' });
  assert.equal(limit.outcome, 'failed');
  assert.equal(limit.failureKind, 'usage_limit');
  assert.equal(limit.retryAt, '2026-09-30T15:50:00.000Z');
  assert.equal(limit.sessionId, session);
  const warning = { ...rejection, rate_limit_info: { status: 'allowed_warning' } };
  for (const events of [[init, warning, done()], [init, { ...rejection, session_id: 'other' }, done()], [init, rejection, warning, done()]]) {
    assert.equal((await adapter(encode(events)).run({ sessionId: session, prompt: 'x' })).outcome, 'completed');
  }
  const neverStarted = await adapter(encode([rejection]), { exitCode: 1 }).run({ sessionId: session, prompt: 'x' });
  assert.equal(neverStarted.failureKind, 'usage_limit');
  assert.equal(neverStarted.sessionId, null);
  const cancelled = await adapter(encode([init, rejection]), { cancelled: true }).run({ sessionId: session, prompt: 'x' });
  assert.equal(cancelled.outcome, 'cancelled');
  assert.equal(cancelled.failureKind, undefined);
});

test('interactive Claude turns expose dispatch tools through a private MCP config removed after the turn', async () => {
  let config;
  const result = await adapter(encode([init, done()]), {}, (args, options) => {
    config = args[args.indexOf('--mcp-config') + 1];
    const value = JSON.parse(readFileSync(config, 'utf8'));
    assert.equal(value.mcpServers.dispatch.type, 'stdio'); assert.match(value.mcpServers.dispatch.env.DISPATCH_TOOL_TOKEN, /^[a-f0-9]{64}$/);
    assert.equal(options.env.ANTHROPIC_API_KEY, undefined); assert.equal(options.input, 'task');
  }).run({ sessionId: session, prompt: 'task', interactive: true, onQuestion: async () => ({ answers: {} }) });
  assert.equal(result.outcome, 'completed'); assert.equal(existsSync(config), false);
});

test('Claude plan usage runs the local /usage command and refuses anything that took a model turn', async () => {
  const calls = [];
  const reply = report => new ClaudeAdapter({ execute: async (command, args, options) => { calls.push([command, args, options]); return { exitCode: 0, output: JSON.stringify(report) }; } });
  const usage = await reply({ is_error: false, num_turns: 0, result: 'Current session: 7% used · resets 1pm' }).limits();
  assert.deepEqual(usage.windows.map(window => [window.label, window.usedPercent]), [['Current session', 7]]);
  assert.deepEqual(calls[0][1], ['-p', '/usage', '--output-format', 'json', '--no-session-persistence']); assert.equal(calls[0][2].inheritEnv, false);
  assert.equal(await reply({ is_error: false, num_turns: 1, result: 'Current session: 7% used' }).limits(), null);
  assert.equal(await reply({ is_error: true, num_turns: 0 }).limits(), null);
});

test('Claude progress is throttled to one update per interval and the completed block still lands', async () => {
  const progress = [], events = [];
  const stream = encode([init, { type: 'stream_event', event: { type: 'message_start' } },
    ...['One ', 'two ', 'three'].map(text => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })),
    { type: 'assistant', message: { content: [{ type: 'text', text: 'One two three' }] } }, done('Finished')]);
  await adapter(stream).run({ workspace: '/tmp', prompt: 'x', onEvent: (kind, message) => events.push([kind, message]), onProgress: value => progress.push(value) });
  assert.deepEqual(progress.filter(Boolean), ['One ']); assert.ok(events.some(([kind, message]) => kind === 'message' && message === 'One two three'));
});

test('Claude derives the MCP allow list from the supplied tools and reports tool ids on every turn kind', async () => {
  let seen;
  const stream = encode([init, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: 'a.js' } }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: 'contents' }] } }, done()]);
  const events = [];
  const worker = new ClaudeAdapter({ bridge: async ({ tools }) => ({ names: tools.map(tool => tool.name), mcp: { command: '/node', args: [], env: {} }, writeConfig: async () => '/tmp/claude-mcp.json', close: async () => {} }), execute: async (command, args, options) => { seen = args; const bytes = Buffer.from(stream.replaceAll(session, args[args.indexOf('--session-id') + 1])); options.onStdout?.(bytes); return { exitCode: 0, output: '' }; } });
  const result = await worker.run({ workspace: '/tmp', prompt: 'task', readOnly: true, tools: { list: [{ name: 'dispatch_browser_snapshot' }], call: async () => ({}) }, onTool: event => events.push(event) });
  assert.equal(result.outcome, 'completed');
  assert.deepEqual(seen.slice(seen.indexOf('--allowedTools'), seen.indexOf('--allowedTools') + 5), ['--allowedTools', 'Read', 'Grep', 'Glob', 'mcp__dispatch__dispatch_browser_snapshot']);
  assert.deepEqual(events.map(event => [event.id, event.name, event.phase, event.output ?? event.input.file_path]), [['t9', 'Read', 'started', 'a.js'], ['t9', 'Read', 'completed', 'contents']]);
});

test('the dispatch MCP server is always loaded so Claude Code sees tool schemas before the first call', () => {
  assert.deepEqual(claudeMcpConfig({ command: '/node', args: ['bridge.mjs'], env: {} }), { mcpServers: { dispatch: { type: 'stdio', alwaysLoad: true, command: '/node', args: ['bridge.mjs'], env: {} } } });
});

test('Ultracode is an effort of the larger models, and brings its agents even while subagents are off', () => {
  const args = claudeArgs({ sessionId: 's', execution: { model: 'opus', effort: 'ultracode' } });
  assert.equal(args[args.indexOf('--effort') + 1], 'ultracode'); assert.ok(!args.includes('Workflow'));
  assert.ok(claudeArgs({ sessionId: 's', execution: { model: 'opus', effort: 'max' } }).includes('Workflow'));
});
