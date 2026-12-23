import { localZone } from '../workflow-definition.mjs';

// The same widget or workflow points at local repository and group ids, which differ on every device. These turn them
// into names and remote addresses, and back.
export class Portable {
  constructor(live, remotes) { this.live = live; this.remotes = remotes; }
  get groups() { return this.live.settingsRegistry.get('desktop.workspaces') ?? []; }

  async repository(id) {
    const project = this.live.projects.find(item => item.id === id);
    return project ? { name: project.name, remote: await this.remotes.of(project.repositoryPath) } : null;
  }
  async project(remote) {
    if (!remote) return null;
    for (const project of this.live.projects) if (await this.remotes.of(project.repositoryPath) === remote) return project;
    return null;
  }

  async widget({ title, html, reads, createdAt, updatedAt }) {
    const portable = async ({ source, label, args, name, projectId, repository }) => ({ source, label, ...(args && { args }), ...(name && { name }), ...((projectId || repository) && { repository: await this.repository(projectId) ?? repository ?? null }) });
    return { title, html, reads: await Promise.all(reads.map(portable)), createdAt, updatedAt };
  }
  async reads(reads) {
    return Promise.all(reads.map(async ({ source, label, args, name, repository }) => ({ source, label, ...(args && { args }), ...(name && { name }), ...(repository !== undefined && { projectId: (await this.project(repository?.remote))?.id ?? null, repository }) })));
  }

  // A repository without a remote address means nothing elsewhere, so it stays with this device and is not sent.
  async group({ name, ticket, title, projectIds }, before) {
    const here = (await Promise.all(projectIds.map(id => this.repository(id)))).filter(item => item?.remote), missing = [];
    for (const item of before?.repositories ?? []) if (!await this.project(item.remote)) missing.push(item);
    return { name, ticket: ticket ?? null, title: title ?? null, repositories: [...here, ...missing] };
  }
  async localGroup(id, { name, ticket, title, repositories = [] }, existing) {
    const found = (await Promise.all(repositories.map(item => this.project(item.remote)))).filter(Boolean).map(project => project.id), own = [];
    for (const projectId of existing?.projectIds ?? []) if (!(await this.repository(projectId))?.remote) own.push(projectId);
    return { id, name, projectIds: [...new Set([...found, ...own])], ...(ticket && { ticket }), ...(title && { title }) };
  }

  async scope({ workspaceId, projectId }) {
    if (workspaceId === 'all') return { all: true };
    if (!workspaceId) return { repository: await this.repository(projectId) };
    const group = this.groups.find(item => item.id === workspaceId);
    return { group: { name: group?.name ?? 'Unavailable project', ticket: group?.ticket ?? null, repositories: (await Promise.all((group?.projectIds ?? []).map(id => this.repository(id)))).filter(Boolean) } };
  }
  async workflow(policy, runsOn) {
    const { workspaceId, projectId, connectionId, zone = localZone(), ...rest } = policy;
    const connection = connectionId && (await this.repository(connectionId) ?? { queue: connectionId });
    return { policy: rest, scope: await this.scope(policy), ...(connection && { connection }), zone, runsOn };
  }

  // Returns the workflow in this device's terms, or what is missing here.
  async localWorkflow({ policy, scope, connection, zone }) {
    const place = await this.localScope(scope);
    if (place.missing) return place;
    const reader = connection?.queue ?? (connection && (await this.project(connection.remote))?.id);
    if (connection && !reader) return { missing: connection.name };
    return { policy: { ...place, ...policy, ...(connection && { connectionId: reader }), ...(zone && zone !== localZone() && { zone }) } };
  }
  async localScope({ all, group, repository }) {
    if (all) return { workspaceId: 'all' };
    if (repository) { const project = await this.project(repository.remote); return project ? { projectId: project.id } : { missing: repository.name }; }
    const same = group && this.groups.find(item => group.ticket ? item.ticket === group.ticket : item.name.toLowerCase() === group.name.toLowerCase());
    return same ? { workspaceId: same.id } : { missing: group?.name ?? 'the project' };
  }
}
