import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { refusalReason } from './branch-push.mjs';
import { active, permitted } from './connectors/settings.mjs';
import { InputError } from './engine.mjs';
import { withHost } from './library/hosts.mjs';
import { git } from './local-tools.mjs';

const pushTimeoutMs = 120_000, cutOff = 'dispatch stopped before this was finished.';
export const withoutCredentials = text => String(text).replace(/\/\/[^/\s@]+@/g, '//');
const originOf = path => git(path, ['remote', 'get-url', 'origin']).catch(() => null);
const pushed = ({ repositoryPath, baseBranch }) => existsSync(join(repositoryPath, '.git/refs/remotes/origin', baseBranch ?? ''));

// Gives a repository its private one on a code host. Until that worked, a note stays with the repository: it is written
// before each step, so a retry knows what the last one reached. Nothing on the host is ever replaced or forced.
export class PrivateRemotes {
  // By repository: whether what is being done now is a retry. A first try has nothing to tell yet.
  working = new Map();
  constructor(live) { this.live = live; }
  get state() { return this.live.engine.store.state; }
  get notes() { return this.state.missingRemotes ?? {}; }

  keep(id, change) {
    this.state.missingRemotes = { ...this.notes, [id]: { ...this.notes[id], ...change } };
    this.live.engine.store.save();
    return this.notes[id];
  }
  forget(id) {
    if (!this.notes[id]) return;
    const { [id]: gone, ...others } = this.notes;
    this.state.missingRemotes = others;
    this.live.engine.store.save();
  }

  hostOf(note, project) {
    const found = this.live.registry.hook(note.connector, 'repository.create');
    const users = found ? this.live.projects.filter(item => item.id !== project.id && active(item, found.connector)) : [], like = users.find(({ id }) => id === note.like) ?? users.at(-1);
    return like ? { ...found, project: like } : null;
  }
  noteOf(project) {
    const note = this.notes[project.id], busy = this.working.get(project.id);
    if (!note || busy === false) return null;
    if (!busy && (note.made || note.bare) && pushed(project)) { this.forget(project.id); return null; }
    const host = this.hostOf(note, project), name = this.live.registry.get(note.connector)?.name ?? note.connector, made = note.made === true;
    const allowed = made || !host || permitted(host.project, this.live.connectors.global, host.connector, host.action);
    return { host: name, connector: note.connector, action: host?.action ?? null, made, permitted: allowed, ...(busy && { busy }), message: busy ? 'Trying again.' : allowed ? note.message : `${host.connector.actions[host.action].label} is turned off for ${name}.` };
  }
  list() { return this.live.projects.flatMap(project => { const problem = this.noteOf(project); return problem ? [{ id: project.id, name: project.name, problem }] : []; }); }

  async publish(host, project) {
    const { id } = project;
    if (this.working.has(id)) throw new InputError(`The private repository of ${project.name} is already being made.`, 409);
    this.working.set(id, Boolean(this.notes[id]));
    try {
      await this.finish(host, project);
      this.forget(id);
    } catch (error) {
      const message = withoutCredentials(error.message).slice(0, 800);
      this.keep(id, { message });
      throw new InputError(message, 409);
    } finally {
      this.working.delete(id);
      this.live.remotesChanged?.();
    }
  }
  async finish(host, project) {
    const { id, repositoryPath: path, baseBranch } = project, origin = await originOf(path);
    const note = this.notes[id] ?? this.keep(id, { connector: host.connector.id, like: host.project.id, bare: !origin, message: cutOff });
    if (!origin || !(note.made || note.bare)) await this.make(host, project, origin);
    this.connect(project);
    try { await git(path, ['push', '-u', 'origin', baseBranch], { timeoutMs: pushTimeoutMs }); }
    catch (error) { throw new Error(`The private repository was made, but the first push did not go through: ${refusalReason(error)}`); }
  }

  async make(host, project, origin) {
    if (!host) throw new Error('No repository here uses that code host any more, so there are no settings to copy.');
    const { connector, project: like } = host, path = project.repositoryPath;
    const made = await this.live.connectors.invoke(like, connector.id, 'repository.create', [{ workspace: path, name: basename(path), remote: origin }]);
    if (typeof made?.url !== 'string') throw new Error(`${connector.name} did not say where it made the repository.`);
    if (!origin) await git(path, ['remote', 'add', 'origin', made.url]);
    const { actions, settings } = like.connectors[connector.id];
    this.keep(project.id, { made: true, message: cutOff, chosen: { actions, settings: { ...settings, ...made.settings } } });
  }
  connect({ id }) {
    const { connector, chosen } = this.notes[id];
    if (!chosen) return;
    const { connectors } = this.live.projects.find(project => project.id === id);
    this.live.setConnector(id, withHost(this.live.registry, connectors, connector, { enabled: true, ...chosen }));
    this.keep(id, { chosen: undefined });
  }

  async act({ project: id, action }) {
    const project = this.live.projects.find(item => item.id === id), note = this.notes[id];
    if (!project) throw new InputError('That repository is no longer on this device.', 404);
    if (!['retry', 'dismiss'].includes(action)) throw new InputError('Choose to try again or to dismiss it.');
    if (this.working.has(id)) throw new InputError(`The private repository of ${project.name} is already being made.`, 409);
    if (action === 'dismiss') this.forget(id);
    else if (note) await this.publish(this.hostOf(note, project), project).catch(error => { if (!this.notes[id]) throw error; });
    return { problem: this.noteOf(project) };
  }
}
