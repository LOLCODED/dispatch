import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { InputError } from './engine.mjs';
import { digest } from './local-tools.mjs';
import { sharedReader } from './ticket-sources.mjs';

const pending = new WeakMap();
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const explanation = (error, fallback) => text(error?.publicMessage, 400) ? error.publicMessage : fallback;

// A local matcher runs only for a permitted connection. No lookup, credential
// probe or model invocation is required to offer an action in an existing chat.
function* sources(live, { projectId, scope } = {}) {
  for (const { connector, run } of live.registry.withHook('chat.match')) {
    const projects = (live.router?.saved ?? live.projects).filter(p =>
      (!projectId || p.id === projectId) && (!scope || scope.projectIds.includes(p.id)));
    const readers = projects.filter(p => live.connectors.active(p, connector.id) &&
      live.connectors.allows(p, connector.id, 'chat.preview'));
    const shared = !projectId && !scope && sharedReader(live, connector, projects, 'chat.preview');
    if (shared) readers.push(shared);
    if (readers.length) yield { connector, run, readers };
  }
}

export const hasChatActions = live => !sources(live).next().done;

function* matches(live, input, options) {
  if (!text(input, 12000)) return;
  for (const source of sources(live, options)) {
    let match;
    try {
      match = source.run(input);
      // A misconfigured asynchronous matcher must not crash the service.
      if (typeof match?.then === 'function') {
        Promise.resolve(match).catch(() => {});
        continue;
      }
    }
    catch { continue; }
    if (text(match?.label, 100)) yield { ...source, label: match.label };
  }
}

export function matchAction(live, input, options) {
  const match = matches(live, input, options).next().value;
  return match ? { label: match.label } : {};
}

function config(live, project, connector) {
  return digest([connector.id, live.connectors.settings(project, connector), live.connectors.memory(project, connector.id)]);
}

function resolve(live, input, options) {
  const choices = new Map();
  for (const { connector, readers } of matches(live, input, options)) {
    for (const project of readers) {
      const connectionId = 'action-' + digest([connector.id, project.id]);
      if (options.connectionId && connectionId !== options.connectionId) continue;
      const fingerprint = config(live, project, connector);
      const permissions = Object.keys(connector.actions).filter(name => connector.actions[name].chatApply &&
        live.connectors.allowsUI(project, connector, name));
      const group = JSON.stringify([fingerprint, permissions, Boolean(project.id)]);
      if (!choices.has(group)) choices.set(group, { connector, project, fingerprint, connectionId });
    }
  }
  if (choices.size > 1) {
    const error = new InputError('Which connection should I use?', 409);
    error.question = { kind: 'connection', text: error.message, candidates: [...choices.values()].map(
      ({ connector, project, connectionId }) => ({ id: connectionId, name: connector.name + ' · ' + (project.id ? project.name : 'Shared') })) };
    throw error;
  }
  return choices.values().next().value;
}

function current(live, plan) {
  const { connector, projectId, fingerprint } = plan;
  const project = (live.router?.saved ?? live.projects).find(p => p.id === projectId);
  if (live.engine.stopping || !project || live.registry.get(connector.id) !== connector ||
      !live.connectors.active(project, connector.id) || !live.connectors.allows(project, connector.id, 'chat.preview') ||
      config(live, project, connector) !== fingerprint)
    throw new InputError('The connection changed. Request a new preview.', 409);
  return project;
}

async function read(live, project, { connector, input }) {
  let result;
  try {
    result = await live.connectors.invoke(project, connector.id, 'chat.preview', [{ input }], { signal: AbortSignal.timeout(55000) });
  } catch (error) {
    throw new InputError(explanation(error, connector.name + ' could not load the preview.'));
  }
  const invalid = () => { throw new InputError('The connection returned an invalid preview.', 502); };
  const { action, message, rows = [], confirmLabel, itemsLabel } = result ?? {};
  if (!text(message, 1000) || !Array.isArray(rows) || rows.length > 30 ||
      (itemsLabel !== undefined && !text(itemsLabel, 100))) invalid();
  if (action !== undefined || confirmLabel !== undefined) {
    if (!rows.length || !text(action, 40) || !Object.hasOwn(connector.actions, action) ||
        connector.actions[action]?.access !== 'write' || !connector.actions[action].chatApply || !text(confirmLabel, 512)) invalid();
  }
  const keys = new Set();
  const items = rows.map(row => {
    if (!text(row?.title, 512) || (row.state !== undefined && !text(row.state, 100))) invalid();
    const { title, state, key, version, payload } = row;
    if (!action) return { title, state };
    if (!text(key, 256) || keys.has(key) || !text(version, 256) || !record(payload)) invalid();
    keys.add(key);
    return { title, state, key, version, payload };
  });
  // Keep only bounded JSON. The client never receives a plugin's write payload.
  let data;
  try { data = JSON.stringify({ message, action, confirmLabel, itemsLabel, items }); }
  catch { invalid(); }
  if (data.length > 65536) invalid();
  const selection = JSON.parse(data);
  if (!isDeepStrictEqual(selection.items.map(r => r.payload), items.map(r => r.payload))) invalid();
  return selection;
}

function present(live, plan, selection, changed = false) {
  const { connector, connectionId, projectId } = plan;
  const { message, action, confirmLabel, itemsLabel, items } = selection;
  const preview = { connectionId, connector: connector.name, itemsLabel };
  const response = { message: (changed ? 'Selection changed. Review the updated preview. ' : '') + message,
    rows: items.map(({ title, state }) => ({ title, ...(state && { state }) })), preview };
  if (!action) return response;
  if (!projectId) {
    response.message += ' This shared connection is read-only.';
    return response;
  }
  const project = current(live, plan);
  const allowed = live.connectors.allowsUI(project, connector, action);
  const tokens = pending.get(live) ?? new Map();
  pending.set(live, tokens);
  const now = Date.now(), token = randomUUID();
  for (const [key, value] of tokens) if (value.expires <= now) tokens.delete(key);
  if (tokens.size >= 64) tokens.delete(tokens.keys().next().value);
  tokens.set(token, { ...plan, selection, allowed, expires: now + 600000 });
  Object.assign(preview, { token, confirmLabel }, !allowed && {
    permission: connector.actions[action].label, permissionScope: project.name,
  });
  return response;
}

export async function previewAction(live, input, options = {}) {
  const selected = resolve(live, input, options);
  if (!selected) return { matched: false };
  const { project, ...source } = selected;
  const plan = { ...source, projectId: project.id, input };
  return present(live, plan, await read(live, project, plan));
}

export async function chatAction(live, request) {
  const { token, operation } = request ?? {};
  if (!text(token, 128) || !['refresh', 'enable', 'confirm'].includes(operation) ||
      Object.keys(request).some(key => !['token', 'operation'].includes(key)))
    throw new InputError('Choose a preview and an action.');
  const tokens = pending.get(live), plan = tokens?.get(token);
  tokens?.delete(token);
  if (!plan || plan.expires <= Date.now())
    throw new InputError('This preview expired or was already used. Refresh the preview.', 409);
  const { connector, selection, allowed } = plan;
  const { action, items } = selection;
  const updated = await read(live, current(live, plan), plan);
  const project = current(live, plan);
  const changed = !isDeepStrictEqual(updated, selection);
  if (operation === 'refresh' || changed) return present(live, plan, updated, changed);
  const permitted = live.connectors.allowsUI(project, connector, action);
  if (operation === 'enable' && !allowed && !permitted)
    live.setConnector(project.id, { [connector.id]: { actions: { [action]: true } } });
  if (operation !== 'confirm' || !allowed || !permitted) return present(live, plan, updated);

  const batch = Object.freeze({
    check() {
      if (!live.connectors.allowsUI(current(live, plan), connector, action))
        throw new InputError('The permission changed.', 409);
    },
  });
  async function apply({ title, payload }) {
    try {
      const result = await live.connectors.callUI(current(live, plan), connector, action,
        connector.actions[action].chatApply, payload, { batch });
      if (result?.confirmed === true) return;
    } catch (error) {
      // A response can be lost after a successful write. Never replay automatically.
      return { title, reason: explanation(error, 'Update unconfirmed. Verify before retrying.') };
    }
    return { title, reason: connector.name + ' did not confirm this update.' };
  }
  const failures = [];
  for (let offset = 0; offset < items.length; offset += 3) {
    const results = await Promise.all(items.slice(offset, offset + 3).map(apply));
    failures.push(...results.filter(Boolean));
  }
  const total = items.length, confirmed = total - failures.length;
  const message = connector.name + ' confirmed ' + confirmed + ' of ' + total + ' changes.';
  return { message, completed: true, confirmed, total, failures };
}
