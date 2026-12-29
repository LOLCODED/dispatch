import { InputError } from '../engine.mjs';
import { connectionSwitches, describeConnections } from '../connectors/setup.mjs';
import { LostSetup } from './lost-setup.mjs';
import { installedTools } from './tools.mjs';
import { providerCatalog } from '../providers.mjs';

const checkEveryMs = 300_000, settlingMs = 20_000;
const terminalFields = ({ id, name, profile, access, status, activity, createdAt }) => ({ id, name, profile, access, status, activity, createdAt });
const modelFields = ({ provider, model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts }) => ({ provider, model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts });

// What someone choosing where to run a chat sees of a device: enough to choose it, and nothing that signs in anywhere.
export class DeviceDetails {
  providers = [];
  connections = [];
  connectionsCheckedAt = 0;
  checkedAt = 0;
  constructor(live, remotes) { this.live = live; this.remotes = remotes; this.lost = new LostSetup(live.engine.store); }
  jobs() { return this.live.jobs.recent(); }
  openTerminals() { return (this.terminals?.list() ?? []).filter(({ status, command, chatShell }) => status === 'running' && !command && !chatShell).map(terminalFields); }
  needs() { return { broken: this.live.needs?.broken() ?? [], missing: this.live.needs?.missing() ?? [], asking: this.live.needs?.asking() ?? [] }; }

  async refreshProviders({ now = false } = {}) {
    const enabled = this.live.providers.enabledIds(), key = enabled.join();
    if (!now && this.key === key && Date.now() - this.checkedAt < (this.lost.waits('agent') ? settlingMs : checkEveryMs)) return;
    Object.assign(this, { key, checkedAt: Date.now() });
    const known = providerCatalog.filter(({ id }) => enabled.includes(id));
    this.providers = await Promise.all(known.map(async ({ id, name }) => ({ id, name, ready: await this.ready(id) })));
    this.lost.note('agent', this.providers);
    await this.listModels();
  }
  // Whoever looks at the setup may have just signed in, so the other devices hear of it now and not minutes later.
  recheck(kind) { (kind === 'agent' ? this.refreshProviders({ now: true }) : this.refreshConnections({ now: true })).catch(error => console.error('Checking sign-ins:', error.message)); }
  // Notices a sign-in that ran out before someone needs it, also while no other device asks.
  watchSetup() { Promise.all([this.refreshProviders(), this.live.connectorPlugins.loadAll().then(() => this.refreshConnections())]).catch(error => console.error('Checking sign-ins:', error.message)); }
  // Someone may be signing in there right now, so one that is on but not ready is looked at more often.
  async refreshConnections({ now = false } = {}) {
    const { connectors } = this.live, key = connectionSwitches(connectors).map(({ id, on }) => `${id}:${on}`).join();
    const everyMs = this.connections.some(({ on, state }) => on && state !== 'ready') ? settlingMs : checkEveryMs;
    if (!now && this.connectionsKey === key && Date.now() - this.connectionsCheckedAt < everyMs) return;
    Object.assign(this, { connectionsKey: key, connectionsCheckedAt: Date.now() });
    this.connections = await describeConnections(connectors);
    this.lost.note('connection', this.connections.filter(({ on }) => on).map(item => ({ ...item, ready: item.state === 'ready' })));
  }
  async setConnection({ id, on }) {
    if (typeof on !== 'boolean') throw new InputError('Choose on or off.');
    await this.live.connectorPlugins.loadAll();
    if (!connectionSwitches(this.live.connectors).some(connection => connection.id === id)) throw new InputError('That device does not have this connection. Add it there, or update dispatch on both sides.');
    this.live.setGlobalConnector({ id, enabled: on });
    await this.refreshConnections({ now: true });
    return this.connections.find(connection => connection.id === id);
  }
  // An agent that was just added or signed in has no models listed yet, and nobody opens the model settings on a server.
  async listModels() {
    const listed = this.live.modelCatalog?.allModels ?? [];
    if (this.providers.some(({ id, ready }) => ready && !listed.some(model => model.provider === id))) await this.live.refreshModels().catch(() => {});
  }
  async ready(id) {
    try { const { available, authenticated } = await this.live.providers.adapter(id).capabilities(); return Boolean(available && authenticated); } catch { return false; }
  }

  // Which connection each repository there delivers through, so a chat about one is not asked to turn on another.
  deliveries(remotes) {
    const { projects, connectors } = this.live;
    return Object.fromEntries(projects.map((project, index) => [remotes[index], connectors.deliveryConnector(project)?.id]).filter(([remote, id]) => remote && id).slice(0, 500));
  }

  // What became of repositories another device had made here. It names only the ones it was told about before.
  async made(ids) {
    const { projects, starters } = this.live, found = projects.filter(({ id }) => Array.isArray(ids) && ids.includes(id));
    return Promise.all(found.map(async project => ({ id: project.id, name: project.name, remote: await this.remotes.of(project.repositoryPath), problem: starters.remotes.noteOf(project) })));
  }

  async read() {
    await this.live.connectorPlugins.loadAll();
    await Promise.all([this.refreshProviders(), this.refreshConnections()]);
    const { modelCatalog, projects } = this.live, remotes = await Promise.all(projects.map(project => this.remotes.of(project.repositoryPath)));
    return {
      platform: process.platform, tools: installedTools(), providers: this.providers, connections: this.connections,
      models: (modelCatalog?.models ?? []).slice(0, 200).map(modelFields), repositories: [...new Set(remotes.filter(Boolean))].slice(0, 500), deliveries: this.deliveries(remotes),
      defaults: { model: this.live.modelDefault, access: this.live.accessMode, afk: this.live.afk },
    };
  }
}
