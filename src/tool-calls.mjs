import { requestedProjects } from './workspaces.mjs';
import { approvalModes } from './approval-modes.mjs';
import { chatConnections, mayRequestWorktrees, readOnlyChat } from './chat-access.mjs';
import { directorTool, control } from './director-control.mjs';
import { widgetsTool } from './widgets.mjs';
import { randomUUID } from 'node:crypto';
import { InputError } from './engine.mjs';
import { riskEnabled } from './risk-policy.mjs';
import { bridgeQuestions, permissionTool, toolSet } from './dispatch-tools.mjs';
import { browserReview } from './browser-review.mjs';
import { httpApps, usesBrowser } from './linked-repositories.mjs';
import { ToolOutput, boundedView } from './views.mjs';
import { perTask } from './task-databases.mjs';

const limits = { args: 16_000, widget: 40_000, result: 24_000, view: 14_000 };
// A step record is one line of at most 32k; a view that would not fit is left to the text result.
const taskDatabaseOf = (live, run) => { const name = live.taskDatabases?.saved(run)?.task.name; return name ? { taskDatabase: name } : {}; };
const fitting = view => view && JSON.stringify(view).length <= limits.view ? view : null;
const textContent = value => [{ type: 'text', text: (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, limits.result) }];
// Claude Code runs the input it gets back, so a large file has to return whole.
const uncut = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

// A chat from another computer works with this server as its owner set it up. Changing that takes the server's own screen.
const ownerOnly = { handoff: false, settings: false, repository: false, later: false, workflow: false, devices: false };

// One handler for every dispatch tool, whichever CLI transported the call.
export class DispatchToolCalls {
  constructor(live) { this.live = live; this.requests = new WeakMap(); }
  tools(run, contract, { readOnly = false } = {}) {
    const allowPreview = !(this.live.engine?.desktop && readOnlyChat(run)) ||
      /\b(?:open|use|test in|check in) (?:the |a )?browser\b/i.test(run.input);
    const browser = allowPreview && (usesBrowser(run) || this.#looksAround(run)) && Boolean(this.live.browserCall);
    const connectors = readOnly && contract.readOnlyTools !== true ? [] : this.connectorTools(run, readOnly);
    const director = this.live.engine?.desktop && run.director && (!readOnly || contract.readOnlyTools === true);
    const discovery = mayRequestWorktrees(run) && (!readOnly || contract.readOnlyTools || contract.discovery) && this.live.router.saved.length;
    const chats = Boolean(this.live.chatReader?.offered(run)) && ['home', 'full', ...approvalModes].includes(this.live.runAccess(run)) && (!readOnly || contract.readOnlyTools === true);
    return [...(director ? [directorTool] : []), ...(director && !readOnly && run.remote?.stored !== false ? [widgetsTool] : []), ...toolSet({ agents: Boolean(this.live.helpers?.others(run).length) && (!readOnly || contract.readOnlyTools === true), show: Boolean(this.live.shown) && (!readOnly || contract.readOnlyTools === true), discovery, risk: !readOnly && riskEnabled(run.project), question: contract.questions === 'tool' && !readOnly && !this.live.afk, command: Boolean(this.live.ownerCommands?.ready) && !this.live.afk && (!readOnly || contract.readOnlyTools === true), handoff: Boolean(this.live.handoffs) && !this.live.isAway(run) && (!readOnly || contract.readOnlyTools === true), chats, steer: chats && Boolean(this.live.steering) && !this.live.isAway(run), job: Boolean(this.live.jobs?.ready) && !readOnly && ['full', ...approvalModes].includes(this.live.runAccess(run)), devices: Boolean(this.live.deviceTool) && Boolean(run.director) && !readOnly && !run.workflowKey && !this.live.isAway(run), workflow: Boolean(this.live.director) && (Boolean(run.workflowKey) || Boolean(run.director) && !readOnly) && (!readOnly || contract.readOnlyTools === true), later: Boolean(this.live.parked?.ready) && !run.workflowKey && !this.live.isAway(run) && (!readOnly || contract.readOnlyTools === true), memory: run.project?.memory !== false && !readOnly, browser: browser && (!readOnly || contract.readOnlyTools === true), http: !readOnly && run.kind !== 'answer' && Boolean(this.live.httpCall) && httpApps(run).length > 0, sql: Boolean(this.live.databases?.available(run.project).length) && (!readOnly || contract.readOnlyTools === true), service: !readOnly && run.kind !== 'answer' && Boolean(this.live.services) && (browser || [run, ...(run.linked ?? [])].some(owner => owner.project?.services?.length)), ci: !readOnly && Boolean(this.live.ci?.available(run)), settings: !readOnly && Boolean(this.live.settingsTool), database: !readOnly && run.kind === 'change' && Boolean(this.live.taskDatabases) && Boolean(perTask(run.project)), review: !readOnly && run.kind !== 'answer', repository: !readOnly && run.kind === 'change' && Boolean(this.live.repositories), permission: !readOnly && contract.permissionPrompts === 'tool' && Boolean(this.live.sensitiveWrites), ...(run.remote && ownerOnly) }), ...connectors];
  }
  // Without a repository there is no setting to ask. A chat that may already use the whole computer may look at a page too.
  #looksAround(run) { return (run.projectId === null || run.scratch === true) && this.live.runAccess(run) === 'full'; }
  connectorTools(run, readOnly) {
    const service = this.live.connectors;
    if (!service) return [];
    return [...service.agentTools(run.project, { readOnly: readOnly || readOnlyChat(run) }), ...chatConnections(this.live, run).flatMap(({ connector, project }) =>
      service.agentTools(project, { readOnly: true }).filter(tool => service.connectorOfTool(tool.name) === connector))];
  }
  connectorCall(run, name, args, options) {
    const service = this.live.connectors, shared = chatConnections(this.live, run).find(item => item.connector === service.connectorOfTool(name));
    return service.callTool(shared?.project ?? run.project, name, args, { ...options, readOnly: options.readOnly || readOnlyChat(run) || Boolean(shared) });
  }
  permissionOnly(run, options) {
    const list = [permissionTool];
    return { list, call: (name, args) => this.call(run, name, args, { ...options, tools: list }) };
  }
  async call(run, name, args, { tools, signal, readOnly = false } = {}) {
    const tool = tools.find(item => item.name === name);
    if (!tool) return { content: textContent({ error: 'Unknown dispatch tool.' }), isError: true };
    // A permission request carries the whole file the agent wants to write.
    if (tool.kind !== 'permission' && JSON.stringify(args ?? {}).length > (['widgets', 'show', 'guide', 'question', 'agent', 'job'].includes(tool.kind) ? limits.widget : limits.args)) return { content: textContent({ error: 'Tool arguments are too large.' }), isError: true };
    const callId = randomUUID(), started = Date.now();
    const record = step => { if (tool.kind !== 'permission') this.live.steps?.append(run, { callId, name, ...step }); };
    record({ kind: 'tool.call', server: 'dispatch', input: args ?? {} });
    try {
      const raw = await this.shownFor(run, tool, await this.dispatch(run, tool, args ?? {}, { signal, readOnly })), result = raw instanceof ToolOutput ? raw.value : raw, view = fitting(boundedView(raw instanceof ToolOutput ? raw.view : result?.view));
      const content = Array.isArray(result?.content) ? result.content : textContent(result), isError = result?.isError === true;
      record({ kind: 'tool.result', output: content.filter(item => item.type === 'text').map(item => item.text).join('\n'), isError, durationMs: Date.now() - started, imageArtifactIds: result?.artifactIds ?? [], ...(view && { view: { ...view, label: view.label ?? this.toolLabel(tool) } }) });
      return { content, isError };
    } catch (error) {
      const message = String(error.message ?? error).slice(0, 2000);
      record({ kind: 'tool.result', output: message, isError: true, durationMs: Date.now() - started });
      return { content: Array.isArray(error.content) ? error.content : textContent({ error: message }), isError: true };
    }
  }
  // A connector's tool may hand over files for the operator to see. A file that cannot be shown leaves its answer as it is.
  async shownFor(run, tool, raw) {
    const result = raw instanceof ToolOutput ? raw.value : raw;
    if (tool.kind !== 'connector' || !Array.isArray(result?.show) || !this.live.shown) return raw;
    const { show, ...rest } = result, told = await this.live.shown.showAll(run, show.slice(0, 6)).catch(error => `Not shown: ${error.message}`), value = { ...rest, shown: told };
    return raw instanceof ToolOutput ? new ToolOutput(value, raw.view) : value;
  }
  toolLabel(tool) { return tool.kind === 'connector' ? this.live.connectors.connectorOfTool(tool.name)?.name ?? 'Tool' : 'Tool'; }
  dispatch(run, tool, args, options) {
    if (tool.kind === 'browser-review') return this.review(run, args, options);
    if (tool.kind === 'question') return this.question(run, args, options);
    if (tool.kind === 'later') return this.live.parked.call(run, args);
    if (tool.kind === 'workflow') return this.live.workflowTool.call(run, args, options);
    if (tool.kind === 'chats') return this.live.chatReader.call(run, args);
    if (tool.kind === 'steer') return this.live.steering.call(run, args, options);
    if (tool.kind === 'devices') return this.live.deviceTool.call(run, args, options);
    if (tool.kind === 'handoff') return this.live.handoffs.call(run, args);
    if (tool.kind === 'job') return this.live.jobs.call(run, args, options);
    if (tool.kind === 'command') return this.live.ownerCommands.call(run, args, options);
    if (tool.kind === 'agent') return this.live.helpers.call(run, args, options);
    if (tool.kind === 'show') return this.live.shown.call(run, args);
    if (tool.kind === 'guide') return this.live.guides.call(run, args);
    if (tool.kind === 'risk') return this.live.riskChecks.call(run, args, options);
    if (tool.kind === 'worktrees') {
      if (options.signal?.aborted || this.requests.has(run)) throw new InputError('Worktree request unavailable.');
      const projects = requestedProjects(this.live, run, args.paths, mayRequestWorktrees(run));
      this.requests.set(run, projects.map(p => ({ id: p.id, path: p.repositoryPath })));
      return 'Requested. End this turn without editing. Dispatch will resume in isolation.';
    }
    if (tool.kind === 'repository') return this.live.repositories.call(run, args, options);
    if (tool.kind === 'permission') return this.live.sensitiveWrites.call(run, args, options).then(uncut);
    if (tool.kind === 'memory') return this.live.memoryTool(run, args);
    if (tool.kind === 'browser') return this.live.browserCall(run, tool.name, args, options);
    if (tool.kind === 'http') return this.live.httpCall(run, args, options);
    if (tool.kind === 'service') return this.live.services.call(run, args, options);
    if (tool.kind === 'ci') return this.live.ci.call(run, args, options);
    if (tool.kind === 'database') return this.live.taskDatabases.call(run, args, options);
    if (tool.kind === 'widgets') return this.live.widgets.call(run, args);
    if (tool.kind === 'director') return control(this.live, run, args, options);
    if (tool.kind === 'settings') return this.live.settingsTool.call(run, args, options);
    if (tool.kind === 'sql') return this.live.databases.call(run, args, options);
    if (tool.kind === 'connector') return this.connectorCall(run, tool.name, args, { signal: options.signal, workspace: run.workspace, readOnly: options.readOnly, ...taskDatabaseOf(this.live, run) });
    throw new InputError('Unknown dispatch tool kind.');
  }
  async review(run, args, { signal, readOnly }) {
    if (readOnly || run.kind === 'answer') throw new InputError('UI feedback is available only to the implementation owner.');
    const { answers } = await this.live.interactions.request(run, browserReview(run, args), signal);
    return { feedback: answers?.['browser-feedback']?.answers?.[0] ?? null };
  }
  #withPreviews(questions) { return this.live.chatReader?.previews(questions) ?? questions; }
  async question(run, args, { signal }) {
    const questions = bridgeQuestions(args.questions);
    if (!Array.isArray(questions) || !questions.length || questions.length > 3 || questions.some(question => typeof question.id !== 'string' || typeof question.question !== 'string') || JSON.stringify(questions).length > limits.widget) throw new InputError('Invalid question request.');
    const { answers } = await this.live.interactions.request(run, { kind: 'question', questions: await this.#withPreviews(await this.live.shown?.questions(run, questions) ?? questions), source: 'tool' }, signal);
    return Object.fromEntries(Object.entries(answers ?? {}).map(([id, value]) => [id, value?.answers?.[0] ?? null]));
  }
}
