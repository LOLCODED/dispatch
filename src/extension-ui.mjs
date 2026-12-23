import { existsSync } from 'node:fs';
import { ticketConnections } from './ticket-sources.mjs';
import { InputError } from './engine.mjs';
import { readMedia } from './run-media.mjs';

const workspaceOf = run => !run.worktreeRemovedAt && run.workspace && existsSync(run.workspace) ? run.workspace : null;

export class ExtensionUI {
  constructor(live) {
    this.live = live;
    this.pending = new Map();
  }

  connections(connector, view) {
    const live = this.live;
    if (!live.engine?.desktop || !view.intake || !live.registry.hook(connector.id, 'workflow.scan')) return null;
    return ticketConnections(live, connector, live.router.saved, true)
      .filter(item => live.connectors.allowsUI(item.project, connector, view.requires));
  }

  catalog() {
    return this.live.registry.list.flatMap(connector => Object.entries(connector.ui ?? {}).flatMap(([id, view]) => {
      const projects = this.connections(connector, view)?.map(c => ({ id: c.key, name: c.label })) ?? this.live.savedProjects().filter(project => this.live.connectors.allowsUI(project, connector, view.requires));
      return projects.length ? [{ connector: connector.id, id, kind: view.kind, title: view.title, icon: view.icon ?? connector.icon ?? null, projects: projects.map(({ id, name }) => ({ id, name })) }] : [];
    }));
  }

  resolve(connectorId, id, { projectId, runId }) {
    const connector = this.live.registry.get(connectorId);
    const view = connector && Object.hasOwn(connector.ui ?? {}, id) && connector.ui[id];
    if (!view) throw new InputError('Extension view not found.', 404);
    const run = view.kind === 'run' && typeof runId === 'string' ? this.live.engine.get(runId) : null;
    if (view.kind === 'run' ? !run || projectId !== undefined : runId !== undefined) throw new InputError('Choose the scope of this extension view.');
    const project = this.connections(connector, view)?.find(c => c.key === projectId)?.project ?? this.live.savedProjects().find(item => item.id === (run?.projectId ?? projectId));
    if (!project || !this.live.connectors.allowsUI(project, connector, view.requires)) throw new InputError('This extension view is switched off for the repository.', 403);
    return { connector, view, project, run };
  }

  async request(connectorId, id, input) {
    const { connector, view, project, run } = this.resolve(connectorId, id, input);
    if (input.kind === 'context') {
      return { actions: view.actions.filter(action => this.live.connectors.allowsUI(project, connector, action)), ...(run && { run: { id: run.id, status: run.status }, reference: !run.supersededBy, media: true, stream: true }) };
    }
    if (input.kind === 'intake' && view.intake) return this.intake(connector, project, input);
    if (input.kind !== 'action') throw new InputError('Unknown extension operation.', 404);
    return this.operate(connectorId, { connector, view, project, run }, input);
  }

  async media(connectorId, id, input) {
    const scope = this.resolve(connectorId, id, input);
    if (!scope.run) throw new InputError('Only a run tile can read files.');
    return readMedia(workspaceOf(scope.run), await this.operate(connectorId, scope, input), input);
  }

  // The scope is read again while the stream runs, so turning a connector off or removing the run ends it.
  async stream(connectorId, id, input) {
    const scope = this.resolve(connectorId, id, input);
    if (!scope.run) throw new InputError('Only a run tile can open a stream.');
    const allowed = () => { const { connector, project } = this.resolve(connectorId, id, input); if (!this.live.connectors.allowsUI(project, connector, input.action)) throw new InputError('This connector is off.', 403); };
    return { offered: await this.operate(connectorId, scope, input), allowed };
  }

  async operate(connectorId, { connector, view, project, run }, { action, operation, args }) {
    const operations = view.actions.includes(action) && connector.actions[action].ui;
    if (!operations || !Object.hasOwn(operations, operation)) throw new InputError('Unknown extension operation.', 404);
    const ticket = run?.ticket?.tracker === connectorId ? { id: run.ticket.id, sourceUrl: run.ticket.sourceUrl } : null;
    try { return await this.live.connectors.callUI(project, connector, action, operations[operation], args, { ...(run && { run: { id: run.id, status: run.status, ticket }, workspace: workspaceOf(run) }) }) ?? null; }
    catch (error) { throw new InputError(error.message, error.status ?? 502); }
  }

  async intake(connector, project, { ticket, destination, branch }) {
    const live = this.live;
    if (!live.connectors.allows(project, connector.id, 'ticket.read')) throw new InputError('Reading tickets is switched off for this repository.', 403);
    if (typeof ticket !== 'string' || ticket.length > 12000 || !/^https?:\/\/\S+$/.test(ticket)) throw new InputError('Choose a valid ticket link.');
    let detected;
    try {
      const link = new URL(ticket);
      if (link.username || link.password) throw new Error();
      detected = live.connectors.detect(ticket, project);
    } catch { throw new InputError('Choose a valid ticket link.'); }
    if (detected?.connector !== connector) throw new InputError('Choose a ticket owned by this connector.');
    const automatic = live.engine?.desktop && destination === undefined;
    const readers = live.readers(connector.id).filter(candidate => live.savedProjects().includes(candidate));
    if (!automatic && !readers.length) throw new InputError('No saved repository is allowed to read this ticket.', 403);
    if (destination !== undefined && !readers.some(candidate => candidate.id === destination)) throw new InputError('Choose a repository allowed to read this ticket.', 403);
    if (!automatic && destination === undefined && readers.length > 1) {
      const error = new InputError('Choose a destination repository.', 409);
      error.question = { kind: 'repository', text: error.message, candidates: readers.map(({ id, name }) => ({ id, name })) };
      throw error;
    }
    const projectId = automatic ? 'auto' : destination ?? readers[0].id;
    const key = JSON.stringify([connector.id, detected.ref.sourceUrl ?? ticket, projectId]);
    if (!this.pending.has(key)) {
      const queued = live.create({ input: ticket, projectId, branch }, { extensionIntake: connector.id, ...(automatic && { ticketReader: project }) })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, queued);
    }
    const result = await this.pending.get(key);
    return { runId: result.id };
  }
}
