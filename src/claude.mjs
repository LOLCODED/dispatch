import { approvalModes } from './approval-modes.mjs';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { tmpdir } from 'node:os';
import { runProcess } from './process.mjs';
import { agentEnvironment, cliProblem, localEnvironment } from './local-tools.mjs';
import { claudeEnvironment } from './agent-environment.mjs';
import { ClaudePanels } from './claude-panels.mjs';
import { openToolBridge } from './tool-bridge.mjs';
import { blockedOutcome, browserPointer, browserTool, runJsonLines } from './cli-stream.mjs';
import { claudeLimits, claudeUsageText } from './provider-limits.mjs';
import { permissionTool } from './dispatch-tools.mjs';

// Ultracode is a session mode of Claude Code that its --effort flag also accepts, though --help does not list it.
const ultracode = 'ultracode', efforts = ['low', 'medium', 'high', 'xhigh', 'max', ultracode].map(reasoningEffort => ({ reasoningEffort }));
// Claude Code resolves these documented aliases to the newest model the account can use.
const aliases = [['fable', 'Fable', efforts], ['opus', 'Opus', efforts], ['sonnet', 'Sonnet', efforts], ['haiku', 'Haiku', []]];
// A dispatch_question call waits for the user; larger values overflow Node timers and fire at once.
const unboundedToolTimeoutMs = 2 ** 31 - 1;
// Claude Code leaves artifacts out of -p runs unless this is set; a person's own enableArtifact: false still wins.
const artifactTools = { CLAUDE_CODE_ARTIFACT: '1' };
const mutating = ['Bash', 'Edit', 'Write', 'NotebookEdit'];
// Plan mode waits for an approval nobody gives in a dispatch turn, and session messaging reaches agents outside the ticket's one owner.
const subagentTools = ['Agent', 'Task', 'ListAgents', 'SendMessage', 'Workflow'];
// Claude Code's own timers live in its process, which ends with the turn: what they promise would never run.
const ownTimers = ['CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'];
const excluded = [...ownTimers, 'AskUserQuestion', 'WebFetch', 'WebSearch', 'EnterPlanMode', 'ExitPlanMode'];
const sandboxNetwork = network => network?.hosts?.length || network?.localPorts ? { network: { ...(network.hosts?.length ? { allowedDomains: network.hosts } : {}), ...(network.localPorts ? { allowLocalBinding: true } : {}) } } : {};
const filesystem = (writableRoots, reads, protectedRoots) => writableRoots.length || reads || protectedRoots.length ? { filesystem: { ...(writableRoots.length ? { allowWrite: writableRoots } : {}), ...(protectedRoots.length ? { denyWrite: protectedRoots } : {}), ...(reads ?? {}) } } : {};
const protectedEdits = roots => roots.length ? { permissions: { deny: roots.map(root => `Edit(/${root}/**)`) } } : {};
const sandbox = (writableRoots, network, reads, protectedRoots) => ({ ...protectedEdits(protectedRoots), sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true, ...filesystem(writableRoots, reads, protectedRoots), ...sandboxNetwork(network) } });

const permissionModes = { ask: 'default', auto: 'auto' };

// Owner turns write through Claude's OS sandbox unless the operator chose full access, Auto or Ask first. Prompts go to dispatch's
// permission tool when the turn has it (it approves sandboxed shell commands and file writes in the worktrees) and are refused otherwise.
// Review turns cannot call mutating tools.
export function claudeArgs({ desktop = false, sessionId, resume, execution, readOnly = false, mcpConfig, mcpTools = [], writableRoots = [], readableRoots = [], protectedRoots = [], fullAccess = false, approvals = null, streamInput = false, network = null, reads = null, subagents = false, ownTools = false }) {
  const prompts = mcpConfig && !readOnly && mcpTools.includes(permissionTool.name) ? ['host', '--permission-prompt-tool', `mcp__dispatch__${permissionTool.name}`] : ['none'];
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompts', ...prompts];
  if (ownTools) args.push('--chrome');
  if (streamInput) args.push('--input-format', 'stream-json');
  args.push(...(resume ? ['--resume', sessionId] : ['--session-id', sessionId]));
  if (execution?.model) args.push('--model', execution.model);
  if (execution?.effort) args.push('--effort', execution.effort);
  const allowed = [...(readOnly ? ['Read', 'Grep', 'Glob'] : []), ...(mcpConfig ? mcpTools.map(name => `mcp__dispatch__${name}`) : [])];
  const sandboxed = !readOnly && !fullAccess && !approvals, asks = approvals && !readOnly, open = desktop && !readOnly && (fullAccess || approvals);
  args.push('--permission-mode', readOnly ? 'dontAsk' : fullAccess ? 'bypassPermissions' : permissionModes[approvals] ?? 'acceptEdits', '--disallowedTools', ...(open ? excluded.filter(name => !['WebFetch','WebSearch'].includes(name)) : excluded), ...(subagents || execution?.effort === ultracode ? [] : subagentTools), ...(readOnly ? mutating : []));
  if (sandboxed) args.push('--settings', JSON.stringify(sandbox(writableRoots, network, reads, protectedRoots)));
  if (asks && protectedRoots.length) args.push('--settings', JSON.stringify(protectedEdits(protectedRoots)));
  if ((sandboxed || asks) && (writableRoots.length || protectedRoots.length)) args.push('--add-dir', ...writableRoots, ...protectedRoots);
  if (readOnly && readableRoots.length) args.push('--add-dir', ...readableRoots);
  if (allowed.length) args.push('--allowedTools', ...allowed);
  if (mcpConfig) args.push('--mcp-config', mcpConfig);
  return args;
}

export const ownToolsBrief = ' To show or test something, use the dispatch tools first. Claude Code\'s own tools work too: the operator\'s Chrome (claude-in-chrome) for their browser or a site they are signed in to, and Claude artifacts. An artifact leaves this computer, so publish one only when the operator asks for it, in any words; dispatch_show with save turns a page or document of this chat into the file to publish.';

export function claudeInput(prompt, images = [], read = readFileSync) {
  if (!images.length) return prompt;
  const blocks = images.map(path => ({ type: 'image', source: { type: 'base64', media_type: extname(path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg', data: read(path).toString('base64') } }));
  return JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }, ...blocks] }, parent_tool_use_id: null }) + '\n';
}

const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.filter(item => item?.type === 'text').map(item => item.text).join('\n') : JSON.stringify(value ?? '');
const count = value => Number.isFinite(value) && value >= 0 ? value : null;
export function claudeUsage(usage) {
  if (!usage) return null;
  const [input, created, read, output] = [usage.input_tokens, usage.cache_creation_input_tokens ?? 0, usage.cache_read_input_tokens ?? 0, usage.output_tokens].map(count);
  return { input_tokens: input === null || created === null || read === null ? null : input + created + read, cached_input_tokens: read, output_tokens: output };
}

const resultImages = content => (Array.isArray(content) ? content : []).filter(item => item?.type === 'image' && item.source?.data).slice(0, 4).map(item => ({ type: 'image', mimeType: item.source.media_type, data: item.source.data }));
const progressEveryMs = 300;
export const subagentMark = '↳ ';
const taskStates = { running: 'running', completed: 'completed', failed: 'failed', stopped: 'stopped', killed: 'stopped' };

// A background subagent's tool call returns as soon as it starts; only these task events tell when it really ends.
function taskReporter(onTool, commands) {
  const agents = new Map(), shells = new Map();
  return ({ subtype, task_id: task, task_type: type, tool_use_id: call, is_backgrounded: background, status, description, patch = {} }) => {
    const started = subtype === 'task_started';
    if (started && type === 'local_agent' && call && !agents.has(task)) agents.set(task, call);
    const agentStatus = background || patch.is_backgrounded ? 'running' : started ? null : taskStates[status ?? patch.status];
    if (agents.has(task) && agentStatus) onTool?.({ phase: 'status', id: agents.get(task), name: 'Agent', agentStatus });
    if (started && type === 'local_bash') shells.set(task, call ?? task);
    if (shells.has(task) && agentStatus) onTool?.({ phase: 'background', id: shells.get(task), title: commands.get(call) ?? description, status: agentStatus });
  };
}

export function claudeStream({ sessionId, onEvent, onProgress, onSession, onBrowser, onLimits, onTool, onEnvironment, panelOf = () => null }) {
  const state = { session: null, result: null, mismatch: false, summary: '', progress: '', tools: new Map(), panels: new Map(), commands: new Map(), models: new Map(), progressAt: 0 };
  const toolUse = (block, parentId) => {
    state.tools.set(block.id, block.name);
    const page = panelOf(block.name); if (page) state.panels.set(block.id, { page, input: block.input ?? {} });
    if (block.name === 'Bash') state.commands.set(block.id, block.input?.description || block.input?.command);
    if (browserTool(block.name)) onBrowser?.({ phase: 'started', label: block.name, pointer: browserPointer(block.name, block.input) });
    onTool?.({ id: block.id, name: block.name, phase: 'started', input: block.input ?? {}, ...(parentId && { parentId }) });
    onEvent?.('tool', `${parentId ? subagentMark : ''}${block.name} ${JSON.stringify(block.input ?? {}).slice(0, 1000)}`);
  };
  const panelFor = (block, answer) => {
    const asked = state.panels.get(block.tool_use_id); state.panels.delete(block.tool_use_id);
    if (!asked || block.is_error) return null;
    const { structuredContent, _meta } = answer && typeof answer === 'object' ? answer : {};
    return { ...asked, result: { content: typeof block.content === 'string' ? [{ type: 'text', text: block.content }] : block.content ?? [], ...(structuredContent && { structuredContent }), ...(_meta && { _meta }) } };
  };
  const toolResult = (block, parentId, answer) => {
    const name = state.tools.get(block.tool_use_id) ?? 'tool', images = resultImages(block.content), browser = browserTool(name), panel = panelFor(block, answer);
    if (browser) onBrowser?.({ phase: 'completed', label: name, images });
    onTool?.({ id: block.tool_use_id, name, phase: 'completed', output: text(block.content), isError: block.is_error === true, images: browser ? [] : images, ...(parentId && { parentId }), ...(panel && { panel }) });
    onEvent?.('tool', `${parentId ? subagentMark : ''}${name} · ${block.is_error ? 'failed' : 'completed'}\n${text(block.content).slice(-4000)}`);
  };
  const reportTask = taskReporter(onTool, state.commands);
  const consume = event => {
    onEvent?.('raw', JSON.stringify(event));
    if (event.type === 'system' && event.task_id) reportTask(event);
    if (event.type === 'system' && event.subtype === 'init') {
      if (event.session_id !== sessionId) { state.mismatch = true; return; }
      state.session = event.session_id; onSession?.(event.session_id, event.model); onEnvironment?.(claudeEnvironment(event));
    }
    if (event.type === 'rate_limit_event' && event.rate_limit_info && !event.parent_tool_use_id && (!event.session_id || event.session_id === sessionId)) {
      state.rateLimit = event.rate_limit_info;
      onLimits?.(claudeLimits(state.rateLimit));
    }
    const parentId = event.parent_tool_use_id ?? null;
    if (event.type === 'stream_event' && !parentId) {
      if (event.event?.type === 'message_start') state.progress = '';
      if (event.event?.delta?.type === 'text_delta') { state.progress = (state.progress + event.event.delta.text).slice(-100000); if (Date.now() - state.progressAt >= progressEveryMs) { state.progressAt = Date.now(); onProgress?.(state.progress); } }
    }
    if (event.type === 'assistant' && parentId && event.message?.model && state.models.get(parentId) !== event.message.model) {
      state.models.set(parentId, event.message.model);
      onTool?.({ phase: 'status', id: parentId, name: 'Agent', model: event.message.model });
    }
    if (event.type === 'assistant') for (const block of event.message?.content ?? []) {
      if (block.type === 'text' && block.text.trim() && !parentId) { state.summary = block.text; onProgress?.(''); onEvent?.('message', block.text); }
      if (block.type === 'text' && block.text.trim() && parentId) onTool?.({ phase: 'said', parentId, text: block.text });
      if (block.type === 'tool_use') toolUse(block, parentId);
    }
    if (event.type === 'user') for (const block of Array.isArray(event.message?.content) ? event.message.content : []) if (block.type === 'tool_result') toolResult(block, parentId, event.message.content.length === 1 ? event.tool_use_result : null);
    if (event.type === 'result') {
      state.result = event;
      const denied = Array.isArray(event.permission_denials) ? event.permission_denials : [];
      if (denied.length) onEnvironment?.({ refused: denied.map(item => item.tool_name) });
      if (denied.length) onEvent?.('tool', `Claude Code refused ${denied.length} tool request(s) outside this turn's permissions: ${[...new Set(denied.map(item => item.tool_name))].join(', ').slice(0, 500)}`);
    }
  };
  return { state, consume };
}

export function claudeOutcome({ result, state, sessionId }) {
  const report = state.result, usage = claudeUsage(report?.usage);
  if (result.cancelled) return { outcome: 'cancelled', sessionId, summary: state.summary, usage };
  if (result.timedOut) return { outcome: 'failed', sessionId, summary: 'Claude Code execution timed out.', usage };
  if (!result.malformed && !state.mismatch && state.rateLimit?.status === 'rejected') {
    const seconds = state.rateLimit.resetsAt;
    const retryAt = Number.isFinite(seconds) && seconds > 0 && seconds < 8.64e12 ? new Date(seconds * 1000).toISOString() : null;
    return { outcome: 'failed', failureKind: 'usage_limit', sessionId: state.session, summary: 'Claude Code reached its usage limit.', usage, retryAt };
  }
  if (result.exitCode !== 0 || result.malformed || state.mismatch || !state.session || !report || report.is_error || report.subtype !== 'success') {
    return { outcome: 'failed', sessionId, summary: `Claude Code did not complete a valid turn. ${String(report?.result ?? report?.subtype ?? result.output.slice(-2000)).slice(0, 2000)}`, usage };
  }
  const summary = typeof report.result === 'string' && report.result.trim() ? report.result : state.summary;
  return { outcome: blockedOutcome(summary), sessionId, summary, usage };
}

// Claude Code defers MCP tools behind tool search by default; agents then call dispatch tools before loading their schemas and guess the arguments.
export const claudeMcpConfig = mcp => ({ mcpServers: { dispatch: { type: 'stdio', alwaysLoad: true, ...mcp } } });

export class ClaudeAdapter {
  constructor({ execute = runProcess, command = 'claude', bridge = openToolBridge, panels = new ClaudePanels({ command }) } = {}) { this.panels = panels; this.execute = execute; this.command = command; this.bridge = bridge; }
  get contract() { return { questions: 'tool', tools: 'mcp', browserTools: 'mcp', sessions: true, modelSwitch: true, streaming: true, readOnlyTurns: true, readOnlyTools: true, writableRoots: true, permissionPrompts: 'tool', approvals: approvalModes }; }
  get commandOptions() { return { inheritEnv: false, env: localEnvironment(), timeoutMs: 10000 }; }
  async probe() {
    const result = await this.execute(this.command, ['--version'], this.commandOptions);
    return result.exitCode === 0 ? { version: result.output.trim() } : { version: null, problem: cliProblem('Claude Code', this.command, result, 'Install it, then refresh.') };
  }
  async version() { return (await this.probe()).version; }
  async capabilities() {
    const { version, problem } = await this.probe();
    if (!version) return { available: false, authenticated: false, detail: problem };
    const auth = await this.execute(this.command, ['auth', 'status'], this.commandOptions);
    return { available: true, authenticated: auth.exitCode === 0, version, detail: auth.exitCode === 0 ? 'Using your local Claude Code login' : 'Run claude auth login in your terminal, then refresh.' };
  }
  async limits() {
    const result = await this.execute(this.command, ['-p', '/usage', '--output-format', 'json', '--no-session-persistence'], { cwd: tmpdir(), inheritEnv: false, env: localEnvironment(), timeoutMs: 30000 });
    let report; try { report = JSON.parse(result.output); } catch { report = null; }
    if (result.exitCode !== 0 || result.timedOut || report?.is_error || report?.num_turns !== 0) return null;
    return claudeUsageText(report.result);
  }
  async models() {
    return { available: true, models: aliases.map(([model, displayName, supportedReasoningEfforts]) => ({ model, displayName, isDefault: false, defaultReasoningEffort: null, supportedReasoningEfforts })), message: 'Claude Code model aliases; the CLI resolves each to the newest version your account can use.' };
  }
  async run({ desktop = false, workspace, sessionId, prompt, images = [], signal, onEvent, onSession, onSpawn, timeoutMs = null, readOnly = false, interactive = false, execution, onQuestion, onMemory, tools, onTool, writableRoots = [], readableRoots = [], protectedRoots = [], fullAccess = false, approvals = null, network = null, reads = null, subagents = false, onProgress, onBrowser, onLimits, onEnvironment }, providerEnv = {}) {
    const id = sessionId ?? randomUUID();
    const unboxed = fullAccess || Boolean(approvals), ownTools = desktop && unboxed && !readOnly && !providerEnv.ANTHROPIC_BASE_URL;
    const handlers = tools?.list?.length ? { tools: tools.list, call: tools.call } : interactive && !readOnly ? { onQuestion, onMemory } : null;
    const bridge = handlers ? await this.bridge(handlers) : null;
    try {
      const mcpConfig = bridge && await bridge.writeConfig('claude-mcp.json', claudeMcpConfig(bridge.mcp));
      const env = agentEnvironment(unboxed, { ...(ownTools && artifactTools), ...(subagents && { CLAUDE_CODE_FORWARD_SUBAGENT_TEXT: '1' }), MCP_TOOL_TIMEOUT: String(timeoutMs ?? unboundedToolTimeoutMs), ...providerEnv }), panelOf = desktop && !readOnly && onTool ? name => this.panels.page(name, { cwd: workspace, env }) : undefined;
      const stream = claudeStream({ sessionId: id, onEvent, onProgress, onSession, onBrowser, onLimits, onTool, onEnvironment, panelOf });
      const result = await runJsonLines(this.execute, this.command, claudeArgs({ desktop, sessionId: id, resume: Boolean(sessionId), execution, readOnly, mcpConfig, mcpTools: bridge?.names ?? [], writableRoots, readableRoots, protectedRoots, fullAccess, approvals, network, reads, subagents, ownTools, streamInput: images.length > 0 }), { cwd: workspace, signal, timeoutMs, input: claudeInput(prompt, images), inheritEnv: false, env, onSpawn, onEvent: stream.consume });
      onProgress?.('');
      return claudeOutcome({ result, state: stream.state, sessionId: id });
    } finally { await bridge?.close(); }
  }
}
