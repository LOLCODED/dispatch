import { InputError } from '../engine.mjs';
import { git } from '../local-tools.mjs';
import { wake } from '../library/resting.mjs';
import { normalizeRemote } from '../sync/collect.mjs';
import { cloneRepository, defaultBranch, repositoryPlace, validPlace } from './repositories.mjs';

const cloneFailed = 'The repository could not be cloned. Check the log of dispatch.';

// Adds a folder without any check or setup command, so nothing in the repository runs until the owner chooses it.
export async function addWithoutCommands(live, { folder, name, connectors }) {
  const { repositoryPath } = await live.inspect(folder), saved = live.projects.find(project => project.repositoryPath === repositoryPath);
  return saved ?? await wake(live, project => project.repositoryPath === repositoryPath) ?? live.saveProject({ repositoryPath, name, baseBranch: await defaultBranch(repositoryPath), confirmed: true, validation: [], ...(connectors && { connectors }) });
}

// Brings the repositories of a chat from another device onto this one, with this device's own Git sign-in.
export class LocalCopies {
  jobs = new Map();
  constructor({ live, sync, clone = cloneRepository }) { Object.assign(this, { live, sync, clone }); }

  list() { return [...this.jobs.values()]; }
  set(remote, change) { this.jobs.set(remote, { ...this.jobs.get(remote), ...change }); }

  async wanted({ chat, remote }) {
    const found = (await this.sync.localRepositories(this.sync.thread(chat).turns)).find(item => item.remote && item.remote === remote);
    if (!found) throw new InputError('Choose a repository of this chat.', 404);
    if (found.path) throw new InputError(`${found.name} is already on this computer.`, 409);
    return { ...found, place: validPlace(found.place) ? found.place : repositoryPlace(`https://${remote}`) };
  }

  async add(input) {
    if (input.action === 'forget') return { forgotten: this.jobs.get(input.remote)?.state !== 'cloning' && this.jobs.delete(input.remote) };
    if (!['clone', 'use'].includes(input.action)) throw new InputError('Choose what to do with this repository.');
    if (this.jobs.get(input.remote)?.state === 'cloning') throw new InputError('This repository is already being cloned.', 409);
    const wanted = await this.wanted(input);
    if (input.action === 'use') return this.use(wanted, input.path);
    return this.begin(wanted);
  }

  begin(wanted) {
    if (this.jobs.get(wanted.remote)?.state === 'cloning') return this.jobs.get(wanted.remote);
    if (!wanted.place) throw new InputError(`${wanted.name} has no address this computer can clone. Choose its folder instead.`, 409);
    this.set(wanted.remote, { remote: wanted.remote, name: wanted.name, state: 'cloning', step: null, percent: null, problem: null, project: null });
    this.fetch(wanted).catch(error => {
      if (!error.status) console.error('Cloning a repository:', error);
      this.set(wanted.remote, { state: 'failed', problem: error.status ? error.message : cloneFailed });
    });
    return this.jobs.get(wanted.remote);
  }

  // One that was here before comes back as it was, folder and all.
  async fetch({ remote, name, place, connectors }) {
    const known = await wake(this.live, async project => await this.sync.remotes.of(project.repositoryPath) === remote);
    if (known) return this.done(remote, name, known);
    const folder = await this.clone(place, { onProgress: progress => this.set(remote, progress) });
    await this.keep(remote, name, folder, connectors);
  }

  async use({ remote, name }, path) {
    if (typeof path !== 'string' || !path.trim()) throw new InputError('Choose a folder.');
    const { repositoryPath } = await this.live.inspect(path), origin = await git(repositoryPath, ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }).then(normalizeRemote, () => null);
    if (origin !== remote) throw new InputError(origin ? `That folder is ${origin}, not ${remote}.` : `That folder has no Git address, so it cannot be matched with ${remote}.`, 409);
    return this.keep(remote, name, repositoryPath);
  }

  async keep(remote, name, folder, connectors) {
    return this.done(remote, name, await addWithoutCommands(this.live, { folder, name, connectors }));
  }
  done(remote, name, project) {
    this.sync.remotes.forget();
    this.set(remote, { remote, name, state: 'done', problem: null, project: project.id });
    return this.jobs.get(remote);
  }
}
