import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { InputError } from './engine.mjs';
import { ticketConnections } from './ticket-sources.mjs';

// A browser can confirm a short-lived selection, never supply a write payload.
const pending = new WeakMap();
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
const positive = value => Number.isSafeInteger(value) && value > 0;
const identifier = value => text(value, 128) && /^[\w-]+$/.test(value);

function configuration(live, { project, connector }) {
  const settings = live.connectors.settings(project, connector);
  const memory = live.connectors.memory(project, connector.id);
  return createHash('sha256').update(JSON.stringify([settings, memory])).digest('hex');
}

function currentConnection(live, plan) {
  const { connector, projectId, config } = plan;
  const project = (live.router?.saved ?? live.projects).find(p => p.id === projectId);
  const current = project && live.registry.get(connector.id) === connector &&
    ticketConnections(live, connector, [project], false)[0];
  if (live.engine.stopping || !current || configuration(live, current) !== config)
    throw new InputError('The board connection changed. Check the board again.', 409);
  return current;
}

async function readMove(live, { connector, project }, input, signal) {
  const hook = live.registry.hook(connector.id, 'ticket.previewMove');
  const board = Object.entries(connector.ui ?? {}).find(([, view]) => view.intake && view.requires === hook?.action);
  if (hook?.access !== 'read' || !board)
    throw new InputError('This connection does not support ticket move previews. No tickets were moved.');
  if (!live.connectors.allowsUI(project, connector, hook.action))
    throw new InputError('Board reads are switched off. No tickets were moved.', 403);
  let result;
  try {
    result = await live.connectors.invoke(project, connector.id, 'ticket.previewMove', [{ input }], { signal });
  } catch (error) {
    throw new InputError(error.message + ' No tickets were moved.');
  }
  const invalid = () => { throw new InputError('The board returned an invalid preview. No tickets were moved.', 502); };
  const { action, message, rows, sprint, destination, destinationLabel } = result ?? {};
  const [id, view] = board;
  if (!['iteration', 'state'].includes(action) || !view.actions.includes(action) ||
      connector.actions[action]?.access !== 'write' || !connector.actions[action].ui?.move ||
      !text(message, 1000) || !Array.isArray(rows) || rows.length > 30 ||
      (sprint !== undefined && !identifier(sprint))) invalid();
  const actionable = destination !== undefined;
  if (actionable && (!rows.length || !text(destinationLabel, 400) || !text(destination, 400) ||
      (action === 'iteration' && (!identifier(destination) || !sprint || destination === sprint)))) invalid();
  const ids = new Set();
  const tickets = rows.map(row => {
    if (!text(row?.input, 2000) || !text(row.title, 512) || !text(row.state, 100) || !/^https?:\/\/\S+$/i.test(row.input)) invalid();
    try {
      const url = new URL(row.input), match = live.connectors.detect(row.input, project);
      if (url.username || url.password || match?.connector !== connector) invalid();
      if (actionable && (!positive(row.id) || !positive(row.revision) || String(match.ref.id) !== String(row.id) || ids.has(row.id))) invalid();
    } catch { invalid(); }
    ids.add(row.id);
    return { input: row.input, title: row.title, state: row.state, id: row.id, revision: row.revision };
  });
  return { message: message.trim(), selection: { id, action, sprint, destination, destinationLabel, tickets } };
}

function present(live, plan, preview, changed = false) {
  const { connector, project, key } = plan.projectId ? currentConnection(live, plan) : plan.shared;
  const { id, action, sprint, destination, destinationLabel, tickets } = preview.selection;
  const allowed = live.connectors.allowsUI(project, connector, action);
  const response = {
    message: (changed ? 'The selection changed. Review the updated preview. ' : '') + preview.message,
    rows: tickets.map(({ input, title, state }) => ({ input, title, state })),
    board: { connector: connector.id, id, connectionId: key, ...(sprint && { sprint }) },
    ...(!allowed && { permission: connector.actions[action].label }),
  };
  if (!destination || !plan.projectId) {
    response.message += !plan.projectId && destination ? ' This shared connection is read-only.' : ' No tickets were moved.';
    return response;
  }
  const tokens = pending.get(live) ?? new Map();
  pending.set(live, tokens);
  const now = Date.now(), token = randomUUID();
  for (const [key, value] of tokens) if (value.expires <= now) tokens.delete(key);
  if (tokens.size >= 64) tokens.delete(tokens.keys().next().value);
  tokens.set(token, { ...plan, selection: preview.selection, allowed, expires: now + 600000 });
  response.move = { token, destination: destinationLabel, connector: connector.name,
    ...(!allowed && { permissionScope: project.name }) };
  return response;
}

export async function previewMove(live, connection, input, signal) {
  const { connector, project } = connection;
  const plan = project.id ? { connector, projectId: project.id, config: configuration(live, connection), input } : { shared: connection };
  return present(live, plan, await readMove(live, connection, input, signal));
}

export async function ticketMove(live, request) {
  const { token, operation } = request ?? {};
  if (!text(token, 128) || !['refresh', 'enable', 'move'].includes(operation) ||
      Object.keys(request).some(key => !['token', 'operation'].includes(key)))
    throw new InputError('Choose a ticket move preview and an action.');
  const tokens = pending.get(live), plan = tokens?.get(token);
  tokens?.delete(token);
  if (!plan || plan.expires <= Date.now())
    throw new InputError('This preview expired or was already used. Check the board again.', 409);

  const { connector, selection, input, allowed } = plan;
  const { action, destination, destinationLabel, tickets } = selection;
  const preview = await readMove(live, currentConnection(live, plan), input, AbortSignal.timeout(55000));
  const { project } = currentConnection(live, plan);
  const changed = !isDeepStrictEqual(preview.selection, selection);
  if (operation === 'refresh' || changed) return present(live, plan, preview, changed);
  const permitted = live.connectors.allowsUI(project, connector, action);
  if (operation === 'enable' && !allowed && !permitted)
    live.setConnector(project.id, { [connector.id]: { actions: { [action]: true } } });
  if (operation !== 'move' || !allowed || !permitted) return present(live, plan, preview);

  // The connector can recheck permission immediately before a write after its own reads.
  const batch = Object.freeze({
    check() {
      const current = currentConnection(live, plan);
      if (!live.connectors.allowsUI(current.project, connector, action))
        throw new InputError('The board permission changed.', 409);
    },
  });
  async function apply({ id, revision, title }) {
    try {
      const current = currentConnection(live, plan);
      const updated = await live.connectors.callUI(current.project, connector, action, connector.actions[action].ui.move,
        { id, revision, destination }, { batch });
      if (updated?.id === id && positive(updated.revision) && updated.revision > revision && text(updated.destination, 1000)) return;
    } catch {
      // A failure can follow a successful remote write. Never automatically repeat it.
    }
    return { title, reason: 'Update unconfirmed. Check the ticket before retrying.' };
  }
  const failures = [];
  for (let offset = 0; offset < tickets.length; offset += 3) {
    const results = await Promise.all(tickets.slice(offset, offset + 3).map(apply));
    failures.push(...results.filter(Boolean));
  }
  const total = tickets.length, moved = total - failures.length;
  const message = failures.length ? 'Confirmed ' + moved + ' of ' + total + ' moves to ' + destinationLabel + '.' :
    'Moved ' + moved + (moved === 1 ? ' ticket to ' : ' tickets to ') + destinationLabel + '.';
  return { message, completed: true, moved, total, failures };
}
