import { createHash } from 'node:crypto';
import { InputError } from './engine.mjs';

export function ticketSources(live) {
  return live.registry.withHook('workflow.scan')
    .filter(({ connector, access }) => access === 'read' && live.registry.hook(connector.id, 'ticket.read'));
}

// Only fields a plugin explicitly exposes for shared intake may leave its repository settings.
export function queueFields(connector) {
  return Object.entries(connector.settings ?? {}).filter(([, spec]) => spec.queue === true && !spec.secret && spec.type === 'string');
}

function sharedValues(live, connector) {
  const stored = live.connectors.global?.[connector.id]?.queue ?? {};
  return Object.fromEntries(queueFields(connector).filter(([key]) => Object.hasOwn(stored, key)).map(([key]) => [key, stored[key]]));
}

export function queueSetting(live, connector) {
  const fields = queueFields(connector);
  if (!fields.length) return [];
  return [{
    key: 'connectors.' + connector.id + '.queue', type: 'json', stateKey: 'connectorSettings',
    description: 'Shared read connection for ' + connector.name + '. Leave empty to use existing connections.',
    get: () => sharedValues(live, connector),
    set(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).some(key => !fields.some(([name]) => name === key)))
        throw new InputError('Supply only the shared ticket connection fields.');
      let queue;
      try { queue = live.connectors.normalize({ [connector.id]: { settings: value } })[connector.id].settings; }
      catch (error) { throw new InputError(error.message); }
      const settings = live.connectors.global;
      settings[connector.id] = { enabled: false, actions: {}, ...settings[connector.id], queue };
      live.engine.store.state.connectorSettings = settings;
      live.engine.store.save();
    },
  }];
}

export function sharedReader(live, connector, projects, hook) {
  const { id } = connector, service = live.connectors;
  const shared = service.global?.[id];
  const sharedSettings = sharedValues(live, connector);
  if (shared?.enabled && service.allows(null, id, hook) &&
      (Object.keys(sharedSettings).length || !projects.length)) {
    // Ephemeral read context. It is never saved as a project or passed to a worker.
    const actions = Object.fromEntries(Object.entries(connector.actions).filter(([, a]) => a.access !== 'read').map(([key]) => [key, false]));
    return { name: connector.name, connectors: { [id]: { enabled: true, settings: sharedSettings, actions } } };
  }
}

// Resolve permissions afresh on each scan. A connection identifies the read configuration,
// never a checkout. Existing policies can still pin a particular permitted reader.
export function ticketConnections(live, connector, projects, global) {
  const { id } = connector, service = live.connectors, fields = queueFields(connector);
  const active = projects.filter(p => service.active(p, id) && service.allows(p, id, 'workflow.scan'));
  const shared = global && sharedReader(live, connector, projects, 'workflow.scan');
  if (shared) active.unshift(shared);
  const groups = new Map();
  for (const project of active) {
    const settings = service.settings?.(project, connector) ?? {};
    const values = fields.map(([key]) => settings[key] ?? '');
    const config = fields.length ? values : settings;
    const read = service.allows(project, id, 'ticket.read');
    const permissions = Object.keys(connector.actions ?? {}).filter(action => connector.actions[action].ui &&
      service.allowsUI(project, connector, action));
    const fingerprint = JSON.stringify([id, config, service.memory?.(project, id), read, permissions]);
    const key = 'queue-' + createHash('sha256').update(fingerprint).digest('hex');
    if (!groups.has(key)) {
      const title = Object.values(connector.ui ?? {}).find(v => v.intake)?.title ?? connector.name;
      const labels = values.filter(Boolean).map(value => {
        if (!value.startsWith('https://')) return value;
        try {
          const url = new URL(value);
          return url.pathname.split('/').filter(Boolean).at(-1) || url.hostname;
        } catch { return 'Connection'; }
      });
      const label = [title, ...labels].join(' · ');
      groups.set(key, { key, label, project, connector, read, projects: [] });
    }
    if (project.id) groups.get(key).projects.push(project.id);
  }
  const result = [...groups.values()];
  for (const item of result) if (!item.read) item.label += ' · Preview only';
  const labels = result.map(item => item.label);
  for (const item of result) if (labels.indexOf(item.label) !== labels.lastIndexOf(item.label))
    item.label += ' · ' + item.key.slice(-6);
  return result;
}

export function ticketCatalog(live) {
  return ticketSources(live).map(({ connector }) => ({
    id: connector.id,
    fields: queueFields(connector).map(([key, spec]) => ({ key, label: spec.label })),
    values: sharedValues(live, connector),
    connections: ticketConnections(live, connector, live.router.saved, true)
      .map(({ key, label, projects, read, project }) => ({ key, label, projects, read, shared: !project.id })),
  }));
}

// Resolve a pasted reference or a ticket chosen from a preview independently of code routing.
export function readerFor(live, input, scope) {
  const projects = live.router.saved.filter(p => !scope || scope.projectIds.includes(p.id));
  const options = ticketSources(live).flatMap(({ connector }) =>
    ticketConnections(live, connector, projects, !scope))
    .filter(o => {
      if (!o.read || (input.connectionId && input.connectionId !== o.key)) return false;
      try { return live.connectors.detect(input.input, o.project)?.connector === o.connector; }
      catch (error) { throw new InputError(error.message); }
    });
  if (!options.length) {
    if (input.connectionId) throw new InputError('This ticket connection is unavailable. Check your connections.', 409);
    return;
  }
  if (options.length === 1) return options[0].project;
  const error = new InputError('Which ticket connection should I use?', 409);
  error.question = { kind: 'connection', text: error.message, candidates: options.map(o => ({ id: o.key, name: o.label })) };
  throw error;
}
