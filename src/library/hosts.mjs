import { delivers } from '../connectors/contract.mjs';
import { active, permitted } from '../connectors/settings.mjs';
import { repositoryPlace } from '../devices/repositories.mjs';
import { normalizeRemote } from '../sync/collect.mjs';

const freshMs = 60_000, most = 1000;
const signInHidden = text => String(text).replace(/\/\/[^/\s@]+@/g, '//').slice(0, 300);
export const remoteOf = place => normalizeRemote(`https://${place.host}/${place.path}`);

// A repository is delivered by one code host, so choosing one switches the others off there.
export function withHost(registry, connectors, id, chosen) {
  const others = Object.entries(connectors).filter(([other, value]) => (value === true || value?.enabled) && other !== id && delivers(registry.get(other) ?? { actions: {} }));
  return { ...connectors, ...Object.fromEntries(others.map(([other]) => [other, { enabled: false }])), [id]: chosen };
}

function repositoryRow(host, row) {
  const place = repositoryPlace(row?.url), remote = place && remoteOf(place);
  return remote ? { host, remote, place, name: String(row.name ?? place.path).slice(0, 200), private: row.private === true, updatedAt: Date.parse(row.updatedAt) || 0, settings: row.settings ?? {} } : null;
}

// What the code hosts connected on this device can offer. Each connector lists its own, with the sign-in it already has.
export class RepositoryHosts {
  kept = new Map();
  constructor(live) { this.live = live; }
  get service() { return this.live.connectors; }

  // An address or a token file can be set per repository, so the latest one that uses the host lends its settings.
  like(connector) { return this.live.projects.findLast(project => active(project, connector)) ?? null; }
  using() {
    return this.live.registry.withHook('repository.list').filter(({ connector, action }) =>
      this.service.inUse(this.live.projects, connector.id) && permitted(this.like(connector), this.service.global, connector, action));
  }
  async read({ connector }) {
    const known = this.kept.get(connector.id);
    if (known && Date.now() - known.at < freshMs) return known;
    const found = { id: connector.id, name: connector.name, icon: connector.icon ?? null, problem: null, rows: [], at: Date.now() };
    try {
      const rows = await this.service.invoke(this.like(connector), connector.id, 'repository.list', []);
      found.rows = (Array.isArray(rows) ? rows : []).slice(0, most).map(row => repositoryRow(connector.id, row)).filter(Boolean);
      this.kept.set(connector.id, found);
    } catch (error) { found.problem = signInHidden(error.message); }
    return found;
  }
  async list() {
    const found = await Promise.all(this.using().map(host => this.read(host)));
    return { hosts: found.map(({ id, name, icon, problem }) => ({ id, name, icon, problem })), items: found.flatMap(({ rows }) => rows.map(({ settings, ...row }) => row)) };
  }

  // One that came from a host listed here is connected to that host from the start. Writing stays as this device decides.
  async connectorsFor(remote) {
    for (const { connector, rows } of (await Promise.all(this.using().map(async host => ({ ...host, ...await this.read(host) }))))) {
      const row = rows.find(item => item.remote === remote);
      if (row) return withHost(this.live.registry, this.live.brain.connectorDefaults(), connector.id, { enabled: true, settings: { ...this.like(connector)?.connectors[connector.id].settings, ...row.settings } });
    }
  }
}

// The server and this device may both reach a host. One list, and a problem only shows when neither got through.
export function mergeHosts(lists) {
  const hosts = new Map(), items = new Map();
  for (const list of lists) {
    for (const host of list.hosts) if (!hosts.has(host.id) || hosts.get(host.id).problem) hosts.set(host.id, host);
    for (const item of list.items) if (!items.has(item.remote)) items.set(item.remote, item);
  }
  return { hosts: [...hosts.values()], items: [...items.values()].sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name)) };
}
