import { readyDeliveries } from '../when-ready.mjs';

export const contractVersion = 1;

export const runEvents = ['run.ready', 'run.blocked', 'run.failed', 'run.cancelled'];

export const hookNames = new Set([
  'workflow.inbox', 'workflow.merge', 'workflow.scan', 'ticket.detect', 'ticket.read', 'chat.match', 'chat.preview', 'ticket.revision', 'ticket.comment', 'ticket.states', 'ticket.setState',
  'database.url', 'database.connect', 'database.disconnect', 'database.query', 'database.provision', 'database.release', 'database.snapshot', 'database.changes',
  'delivery.push', 'delivery.findPullRequest', 'delivery.openPullRequest', 'delivery.describe', 'delivery.checks', 'delivery.checkLogs', 'delivery.reviews',
  'project.create', 'repository.create', 'repository.list', 'storage.list', 'storage.remove',
  ...runEvents,
]);

export const connectorId = /^[a-z][a-z0-9]{1,30}$/;
const actionId = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const settingKey = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const toolName = /^[a-z][a-z0-9_]{0,39}$/;
// Claude Code names MCP tools mcp__dispatch__<name> and refuses names over 64 characters.
const maxExposedToolName = 48;
const reservedIds = new Set(['text', 'dispatch']);
const fail = (connector, message) => { throw new Error(`Connector ${connector?.id ?? '(unnamed)'}: ${message}`); };
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function validateSetting(connector, key, spec) {
  if (!settingKey.test(key) || !isRecord(spec) || typeof spec.label !== 'string' || !spec.label.trim()) fail(connector, `setting ${key} needs a label.`);
  if (!['string', 'boolean'].includes(spec.type)) fail(connector, `setting ${key} must be a string or boolean.`);
  if (spec.default !== undefined && typeof spec.default !== spec.type) fail(connector, `setting ${key} has a default of the wrong type.`);
  if (spec.secret !== undefined && typeof spec.secret !== 'boolean') fail(connector, `setting ${key} secret must be true or false.`);
  if (spec.pattern !== undefined) { if (typeof spec.pattern !== 'string') fail(connector, `setting ${key} pattern must be a string.`); try { new RegExp(spec.pattern); } catch { fail(connector, `setting ${key} pattern is not a valid regular expression.`); } }
}

export const exposedToolName = (connector, name) => `${connector.id}_${name}`;

function validateTool(connector, name, tool, seen) {
  if (!toolName.test(name) || exposedToolName(connector, name).length > maxExposedToolName) fail(connector, `tool ${name} needs a lowercase name, and with the connector id at most ${maxExposedToolName} characters.`);
  if (!isRecord(tool) || typeof tool.run !== 'function') fail(connector, `tool ${name} needs a run function.`);
  if (typeof tool.description !== 'string' || !tool.description.trim() || tool.description.length > 1000) fail(connector, `tool ${name} needs a description of at most 1,000 characters.`);
  if (!isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object') fail(connector, `tool ${name} inputSchema must be a JSON schema of type object.`);
  if (seen.has(name)) fail(connector, `tool ${name} belongs to two actions.`);
  seen.add(name);
}

function validateSuggestions(connector, suggests) {
  if (suggests === undefined) return;
  if (!isRecord(suggests) || Object.keys(suggests).some(key => key !== 'delivery') || !readyDeliveries.includes(suggests.delivery)) fail(connector, `suggests supports delivery: ${readyDeliveries.join(' or ')}.`);
}

const setupTexts = ['tool', 'guide', 'folder', 'signIn'];
function validateSetup(connector, setup) {
  if (setup === undefined) return;
  const text = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 4000;
  if (!isRecord(setup) || !setupTexts.every(key => text(setup[key])) || !/^https:\/\//.test(setup.guide)) fail(connector, `setup needs ${setupTexts.join(', ')}, with an https guide.`);
  if (!isRecord(setup.install) || !Object.values(setup.install).every(text)) fail(connector, 'setup.install must map a platform to its command.');
  if (setup.signInHelp !== undefined && !text(setup.signInHelp)) fail(connector, 'setup.signInHelp must be text.');
  if (typeof connector.status !== 'function') fail(connector, 'setup needs a status function.');
}

const shortText = (value, limit) => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
function validateStarter(connector, hooks) {
  const { starter } = connector;
  if (hooks.has('project.create') !== (starter !== undefined)) fail(connector, 'project.create and starter come together.');
  if (starter === undefined) return;
  if (!isRecord(starter) || !shortText(starter.label, 30) || !/^(~\/|\/)\S/.test(starter.folder ?? '')) fail(connector, 'starter needs a label of at most 30 characters and a folder starting with ~/ or /.');
  for (const key of ['description', 'example']) if (starter[key] !== undefined && !shortText(starter[key], 200)) fail(connector, `starter.${key} must be text of at most 200 characters.`);
  if (!Array.isArray(starter.actions) || starter.actions.some(id => !Object.hasOwn(connector.actions, id))) fail(connector, 'starter.actions must list action ids to turn on in the new repository.');
}

// An agent must never delete through the switch that lets the owner do it.
function validateStorage(connector, hooks) {
  const actionOf = hook => Object.values(connector.actions).find(action => action.hooks?.[hook]), remove = actionOf('storage.remove');
  if (hooks.has('storage.list') && actionOf('storage.list').access !== 'read') fail(connector, 'storage.list needs a read action.');
  if (!remove) return;
  if (!hooks.has('storage.list')) fail(connector, 'storage.remove needs storage.list.');
  if (remove.access !== 'write' || Object.keys(remove.tools ?? {}).length) fail(connector, 'storage.remove needs a write action of its own, without tools.');
}

const steps = ['run', 'follow', 'offer'];
function validateResult(connector, id, { result, access }) {
  if (result === undefined) return;
  if (!isRecord(result) || !shortText(result.label, 40) || typeof result.run !== 'function' || steps.some(step => result[step] !== undefined && typeof result[step] !== 'function')) fail(connector, `action ${id} result needs a label of at most 40 characters and a run function; follow and offer are optional functions.`);
  if (access !== 'write') fail(connector, `action ${id} result needs a write action.`);
}

function validateAction(connector, id, action, seen, tools) {
  if (!actionId.test(id) || !isRecord(action)) fail(connector, `action ${id} must be an object with a letter-and-digit id.`);
  if (typeof action.label !== 'string' || !action.label.trim()) fail(connector, `action ${id} needs a label.`);
  if (!['read', 'write'].includes(action.access)) fail(connector, `action ${id} access must be read or write.`);
  if ((action.hooks !== undefined && !isRecord(action.hooks)) || (action.tools !== undefined && !isRecord(action.tools))) fail(connector, `action ${id} hooks and tools must be objects.`);
  if (action.ui !== undefined && (!isRecord(action.ui) || Object.entries(action.ui).some(([name, handler]) => !actionId.test(name) || typeof handler !== 'function'))) fail(connector, `action ${id} ui must map operation ids to functions.`);
  if (action.chatApply !== undefined && (typeof action.chatApply !== 'function' || action.access !== 'write'))
    fail(connector, 'chatApply needs a write action and a function.');
  if (Boolean(action.hooks?.['chat.match']) !== Boolean(action.hooks?.['chat.preview']))
    fail(connector, 'chat.match and chat.preview belong on the same read action.');
  if (action.brief !== undefined && !shortText(action.brief, 600)) fail(connector, `action ${id} brief must be text of at most 600 characters.`);
  validateResult(connector, id, action);
  if (!action.chatApply && !action.result && !Object.keys(action.hooks ?? {}).length && !Object.keys(action.tools ?? {}).length && !Object.keys(action.ui ?? {}).length) fail(connector, `action ${id} needs a hook, tool, result button or UI operation.`);
  for (const [name, tool] of Object.entries(action.tools ?? {})) validateTool(connector, name, tool, tools);
  for (const [name, hook] of Object.entries(action.hooks ?? {})) {
    if (!hookNames.has(name)) fail(connector, `unknown hook ${name}.`);
    if (name.startsWith('chat.') && action.access !== 'read') fail(connector, name + ' needs a read action.');
    if (typeof hook !== 'function') fail(connector, `hook ${name} must be a function.`);
    if (seen.has(name)) fail(connector, `hook ${name} belongs to two actions.`);
    seen.add(name);
  }
}

const iconPath = value => value === undefined || (typeof value === 'string' && value.length <= 4000 && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(value));

function validateViews(connector, hooks) {
  if (connector.ui === undefined) return;
  if (!isRecord(connector.ui)) fail(connector, 'ui must map contribution ids to objects.');
  for (const [id, view] of Object.entries(connector.ui)) {
    if (!actionId.test(id) || !isRecord(view) || !['workspace', 'run'].includes(view.kind) ||
      typeof view.title !== 'string' || !view.title.trim() || view.title.length > 80 ||
      typeof view.html !== 'string' || !view.html.trim() || Buffer.byteLength(view.html) > 256_000 ||
      !Array.isArray(view.actions) || view.actions.some(action => !Object.hasOwn(connector.actions, action) || !Object.keys(connector.actions[action].ui ?? {}).length) ||
      !view.actions.includes(view.requires) || connector.actions[view.requires].access !== 'read' ||
      !iconPath(view.icon) || (view.intake !== undefined && (view.intake !== true || view.kind !== 'workspace' || !hooks.has('ticket.read')))) {
      fail(connector, `UI contribution ${id} needs a kind, title, HTML, an icon of SVG path data if it has one, allowed UI actions and a required read action.`);
    }
  }
}

export function validateConnector(connector) {
  if (!isRecord(connector)) throw new Error('A connector must return an object.');
  if (typeof connector.id !== 'string' || !connectorId.test(connector.id) || reservedIds.has(connector.id)) fail(connector, 'id must be 2–31 lowercase letters or digits, start with a letter, and not be text or dispatch.');
  if (typeof connector.name !== 'string' || !connector.name.trim()) fail(connector, 'needs a name.');
  if (connector.status !== undefined && typeof connector.status !== 'function') fail(connector, 'status must be a function.');
  if (!iconPath(connector.icon)) fail(connector, 'icon must be SVG path data for a 24 × 24 view box.');
  if (!isRecord(connector.actions) || !Object.keys(connector.actions).length) fail(connector, 'needs at least one action.');
  const hooks = new Set(), tools = new Set();
  for (const [id, action] of Object.entries(connector.actions)) validateAction(connector, id, action, hooks, tools);
  for (const [key, spec] of Object.entries(connector.settings ?? {})) validateSetting(connector, key, spec);
  for (const [key, spec] of Object.entries(connector.databaseOptions ?? {})) validateSetting(connector, key, spec);
  if (hooks.has('ticket.detect') !== hooks.has('ticket.read')) fail(connector, 'ticket.detect and ticket.read come together.');
  if (hooks.has('ticket.setState') !== hooks.has('ticket.states')) fail(connector, 'ticket.states and ticket.setState come together.');
  if (hooks.has('database.snapshot') !== hooks.has('database.changes')) fail(connector, 'database.snapshot and database.changes come together.');
  if (hooks.has('delivery.openPullRequest') && !hooks.has('delivery.push')) fail(connector, 'delivery.openPullRequest needs delivery.push.');
  for (const hook of ['project.create', 'repository.create']) if (Object.values(connector.actions).some(action => action.hooks?.[hook] && action.access !== 'write')) fail(connector, `${hook} needs a write action.`);
  if (Object.values(connector.actions).some(action => action.hooks?.['repository.list'] && action.access !== 'read')) fail(connector, 'repository.list needs a read action.');
  validateStarter(connector, hooks);
  validateStorage(connector, hooks);
  validateSetup(connector, connector.setup);
  validateSuggestions(connector, connector.suggests);
  validateViews(connector, hooks);
  return connector;
}

export const hooksOf = connector => Object.values(connector.actions).flatMap(action => Object.keys(action.hooks ?? {}));
export const delivers = connector => hooksOf(connector).includes('delivery.push');

export function describeConnector(connector, { builtIn = false } = {}) {
  return {
    id: connector.id, name: connector.name, description: connector.description ?? null, icon: connector.icon ?? null, builtIn, setup: Boolean(connector.setup), suggests: { ...connector.suggests }, starter: connector.starter?.label ?? null, delivers: delivers(connector), tickets: hooksOf(connector).includes('ticket.read'), databases: ['database.url', 'database.connect'].some(hook => hooksOf(connector).includes(hook)), databaseOptions: Object.entries(connector.databaseOptions ?? {}).map(([key, spec]) => ({ key, label: spec.label, description: spec.description ?? null, type: spec.type, default: spec.default ?? (spec.type === 'boolean' ? false : ''), pattern: spec.pattern ?? null })), queries: hooksOf(connector).includes('database.query'), provisions: hooksOf(connector).includes('database.provision'), changes: hooksOf(connector).includes('database.changes'),
    actions: Object.entries(connector.actions).map(([id, action]) => ({ id, label: action.label, description: action.description ?? null, access: action.access, brief: action.brief ?? null, result: action.result?.label ?? null, hooks: Object.keys(action.hooks ?? {}), tools: Object.keys(action.tools ?? {}).map(name => exposedToolName(connector, name)) })),
    settings: Object.entries(connector.settings ?? {}).map(([key, spec]) => ({ key, label: spec.label, description: spec.description ?? null, type: spec.type, default: spec.secret ? '' : spec.default ?? (spec.type === 'boolean' ? false : ''), pattern: spec.pattern ?? null, secret: spec.secret === true })),
  };
}
