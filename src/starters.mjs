import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { delivers } from './connectors/contract.mjs';
import { active, permitted } from './connectors/settings.mjs';
import { commitIdentity } from './commit-identity.mjs';
import { InputError } from './engine.mjs';
import { localPath } from './folders.mjs';
import { git } from './local-tools.mjs';
import { insideRepository } from './new-repository.mjs';

const pushTimeoutMs = 120_000;
const isFolder = path => existsSync(path) && statSync(path).isDirectory();
const within = (parent, path) => { const inner = relative(parent, path); return Boolean(inner) && !isAbsolute(inner) && inner.split(sep)[0] !== '..'; };
const shortPath = path => within(homedir(), path) ? join('~', relative(homedir(), path)) : path;
const withoutCredentials = text => String(text).replace(/\/\/[^/\s@]+@/g, '//');

function named(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 60 || !/[\p{L}\p{N}]/u.test(name) || /[\p{Cc}/\\]/u.test(name)) throw new InputError('Give it a name of up to 60 characters, without slashes.');
  return name;
}

function ideaOf(value) {
  if (value !== undefined && (typeof value !== 'string' || value.length > 4000)) throw new InputError('Keep the idea under 4,000 characters.');
  return value?.trim() ?? '';
}

// A connector can start a new repository of its kind: it makes the folder, dispatch adds it and opens a chat there.
export class Starters {
  constructor(live) { this.live = live; }
  get service() { return this.live.connectors; }
  get folders() { return this.live.engine.store.state.starterFolders ?? {}; }
  setFolder(id, value) {
    const state = this.live.engine.store.state;
    state.starterFolders = { ...state.starterFolders, [id]: localPath(value) }; this.live.engine.store.save();
  }
  using(connector) { return this.live.projects.filter(project => active(project, connector)); }
  folderOf(connector) {
    const latest = this.using(connector).at(-1);
    return this.folders[connector.id] ?? (latest ? dirname(latest.repositoryPath) : localPath(connector.starter.folder));
  }

  // The code host and its settings come from a repository that already uses one, the latest of the same kind first.
  hostFor(connector) {
    for (const project of [...this.using(connector).reverse(), ...[...this.live.projects].reverse()]) {
      const found = this.live.registry.withHook('repository.create').find(({ connector: host }) => active(project, host));
      if (found) return { ...found, project };
    }
    return null;
  }
  describeHost(connector) {
    const host = this.hostFor(connector);
    return host && { id: host.connector.id, name: host.connector.name, action: host.action, label: host.connector.actions[host.action].label, like: host.project.name, permitted: permitted(host.project, this.service.global, host.connector, host.action) };
  }
  list() {
    return this.live.registry.withHook('project.create').filter(({ connector }) => this.service.inUse(this.live.projects, connector.id)).map(({ connector, action }) => ({
      id: connector.id, connector: connector.name, icon: connector.icon ?? null, label: connector.starter.label, description: connector.starter.description ?? null, example: connector.starter.example ?? null,
      action, actionLabel: connector.actions[action].label, permitted: permitted(null, this.service.global, connector, action), folder: shortPath(this.folderOf(connector)),
      turnsOn: connector.starter.actions.map(id => connector.actions[id].label), host: this.describeHost(connector),
    }));
  }

  async parentFolder(value, connector) {
    const path = localPath(value ?? this.folderOf(connector));
    if (!existsSync(path) && isFolder(dirname(path))) mkdirSync(path);
    if (!isFolder(path)) throw new InputError(`There is no folder at ${shortPath(path)}. Choose one that exists.`);
    if (await insideRepository(path)) throw new InputError(`${shortPath(path)} is inside a Git repository. Choose a folder outside it.`);
    return realpathSync(path);
  }
  async make(connector, { name, idea, parent }) {
    let made;
    try { made = await this.service.invoke(null, connector.id, 'project.create', [{ name, idea, folder: parent }]); }
    catch (error) { throw new InputError(withoutCredentials(error.message), error.status ?? 409); }
    if (typeof made?.path !== 'string' || !isFolder(made.path) || !within(parent, realpathSync(made.path))) throw new InputError(`${connector.name} did not say where it made the folder. Look in ${shortPath(parent)}.`, 409);
    return { path: realpathSync(made.path), prompt: typeof made.prompt === 'string' ? made.prompt.slice(0, 8000) : idea };
  }
  // Chats work in worktrees, which need a first commit.
  async firstCommit(path, name) {
    if (!existsSync(join(path, '.git'))) await git(path, ['init', '-b', 'main']);
    if (await git(path, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false)) return;
    await git(path, ['add', '-A']);
    await git(path, [...await commitIdentity(path), 'commit', '-m', `Start ${name}`]);
  }
  async add(connector, path, name) {
    try {
      await this.firstCommit(path, name);
      const actions = Object.fromEntries(connector.starter.actions.map(id => [id, true]));
      const connectors = { ...this.live.brain.connectorDefaults(), [connector.id]: { enabled: true, actions } };
      return await this.live.saveProject({ repositoryPath: path, name, baseBranch: await git(path, ['branch', '--show-current']), confirmed: true, validation: [], connectors });
    } catch (error) { throw new InputError(`It was made in ${shortPath(path)}, but could not be added here: ${error.message.slice(0, 500)} You can add that folder under Repositories.`, 409); }
  }

  async create(input) {
    if (input?.confirmed !== true) throw new InputError('Confirm before dispatch creates it.');
    const found = this.live.registry.hook(input.connector, 'project.create');
    if (!found) throw new InputError('Nothing here can start that.', 404);
    const { connector } = found, name = named(input.name), idea = ideaOf(input.idea), host = input.host === true ? this.hostFor(connector) : null;
    if (input.host === true && !host) throw new InputError('No repository here uses a code host that can create one.');
    const parent = await this.parentFolder(input.folder, connector), made = await this.make(connector, { name, idea, parent });
    const project = await this.add(connector, made.path, name);
    this.setFolder(connector.id, parent);
    const problem = host ? await this.publish(host, project).then(() => null, error => withoutCredentials(error.message).slice(0, 800)) : null;
    return { project: { id: project.id, name: project.name, path: project.repositoryPath }, prompt: made.prompt, problem };
  }

  async publish({ connector, project: like }, project) {
    const path = project.repositoryPath, origin = await git(path, ['remote', 'get-url', 'origin']).catch(() => null);
    const made = await this.service.invoke(like, connector.id, 'repository.create', [{ workspace: path, name: basename(path), remote: origin }]);
    const others = Object.fromEntries(Object.entries(project.connectors).filter(([id, { enabled }]) => enabled && id !== connector.id && delivers(this.live.registry.get(id) ?? { actions: {} })).map(([id]) => [id, { enabled: false }]));
    const { actions, settings } = like.connectors[connector.id];
    this.live.setConnector(project.id, { ...others, [connector.id]: { enabled: true, actions, settings: { ...settings, ...made?.settings } } });
    if (!origin) await git(path, ['remote', 'add', 'origin', made.url]);
    try { await git(path, ['push', '-u', 'origin', project.baseBranch], { timeoutMs: pushTimeoutMs }); }
    catch (error) { throw new Error(`The private repository was made, but the first push did not go through: ${(error.result?.output ?? error.message).trim().slice(-400)}`); }
  }
}
