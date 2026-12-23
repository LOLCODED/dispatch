import { InstalledPlugins, NewestVersions } from '../connectors/installed.mjs';
import { globalConnectorSettings } from '../connectors/settings.mjs';
import { repositoryPlace, validPlace } from '../devices/repositories.mjs';
import { InputError } from '../engine.mjs';
import { homePath } from '../folders.mjs';
import { keeperId } from '../sync/keeper.mjs';
import { remoteOf } from './hosts.mjs';
import { recordId } from './records.mjs';

const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);
const pluginId = remote => recordId(['plugin', remote]);
const nameOf = place => place.path.split('/').at(-1).replace(/\.git$/i, '');
const describe = ({ id, name, icon, description, actions }) => ({ connector: id, name, icon: icon ?? null, description: description ?? '', does: Object.values(actions).map(({ label, access }) => ({ label, access })) });

// The plugins of a profile, in the same list as its repositories. A plugin runs with the owner's permissions, so each
// device takes one only after its owner said yes there, or when the device that sends it manages this one.
export class LibraryPlugins {
  jobs = new Map();
  constructor({ library, installed = new InstalledPlugins(library.sync.thisDevice.root), newest = new NewestVersions() }) { Object.assign(this, { library, installed, newest }); }
  get live() { return this.library.live; }
  get sync() { return this.library.sync; }
  get plugins() { return this.live.connectorPlugins; }

  // An added folder belongs to the device. Only those this profile uses are in its list, so work and home stay apart.
  uses(id) { return globalConnectorSettings(this.live.engine.store.state.connectorSettings)[id]?.enabled === true || this.live.projects.some(project => this.live.connectors.active(project, id)); }
  async here() {
    const found = new Map();
    for (const { path, id, error } of this.plugins.list()) {
      if (!id || !this.uses(id)) continue;
      const remote = await this.sync.remotes.of(path), key = remote ? pluginId(remote) : recordId(['plugin', path]);
      found.set(key, { id: key, path, connector: id, remote, error, commit: this.installed.commitOf(path), about: this.live.registry.get(id) });
    }
    return found;
  }
  stored(id) { const record = this.sync.records.get('plugin', id); return record && !record.body.deleted ? record.body : null; }

  async level() {
    const { sync } = this, kept = new Set();
    for (const { id, remote, path, about, commit, error } of (await this.here()).values()) {
      if (!remote) continue;
      const place = await sync.remotes.place(path), body = about ? { remote, place, ...describe(about) } : null, copy = recordId(['plugin', remote, sync.thisDevice.id]);
      if (body && !same(this.stored(id), body) && (!this.stored(id) || !error)) sync.record('plugin', id, body);
      const state = { remote, commit, broken: Boolean(error) };
      kept.add(copy);
      if (!same(sync.records.get('plugin-copy', copy)?.body, state)) sync.record('plugin-copy', copy, state);
    }
    for (const record of sync.records.of('plugin-copy')) if (record.device === sync.device.id && !record.body.deleted && !kept.has(record.id)) sync.record('plugin-copy', record.id, { deleted: true });
  }

  async items() {
    await this.plugins.loadAll();
    const { sync } = this, here = await this.here(), known = new Set(this.library.devices().map(device => device.id));
    const copies = Map.groupBy(sync.active ? sync.records.of('plugin-copy').filter(record => known.has(record.device) && !record.body.deleted) : [], record => record.body.remote);
    const stored = sync.active ? sync.records.of('plugin').filter(record => !record.body.deleted) : [], ids = new Set([...stored.map(record => record.id), ...here.keys()]);
    const items = await Promise.all([...ids].map(id => this.item(id, here.get(id), copies)));
    return [...items, ...this.arriving(new Set(items.map(item => item.remote)))];
  }
  async item(id, local, copies) {
    const stored = this.stored(id), body = local?.about ? describe(local.about) : stored ?? { name: local.connector, icon: null, description: '', does: [] }, remote = local?.remote ?? stored?.remote ?? null;
    const place = stored?.place ?? (local && remote ? await this.sync.remotes.place(local.path) : null), newest = local?.commit && place ? this.newest.of(remote, place) : null;
    const on = Object.fromEntries((copies.get(remote) ?? []).map(({ device, body: copy }) => [device, { broken: copy.broken }]));
    if (local) on[this.sync.device.id] = { broken: Boolean(local.error) }; else delete on[this.sync.device.id];
    const item = { id, kind: 'plugin', name: body.name, icon: body.icon, description: body.description, does: body.does, remote, git: Boolean(remote), on, here: Boolean(local), folder: local && !local.commit ? homePath(local.path) : null, version: local?.commit?.slice(0, 7) ?? null, usedAt: 0, job: this.job(remote) };
    return { ...item, needs: local ? this.needs(item, local, newest) : null };
  }
  needs({ on }, { remote, commit, error }, newest) {
    if (commit && newest && newest !== commit) return { kind: 'update' };
    if (error) return { kind: 'broken', problem: error };
    return remote && this.mayManageHome() && !on[keeperId] ? { kind: 'home' } : null;
  }
  // One that is being added has no record until it is installed, so its row comes from what was asked for.
  arriving(known) {
    return [...this.jobs].filter(([remote]) => !known.has(remote)).map(([remote, { place, address }]) => ({
      id: pluginId(remote), kind: 'plugin', name: nameOf(place), address, icon: null, description: '', does: [], remote, git: true, on: {}, here: false, folder: null, version: null, usedAt: Date.now(), needs: null, job: this.job(remote),
    }));
  }
  job(remote) { const job = this.jobs.get(remote); return job ? { to: job.to, state: job.state, step: null, percent: null, problem: job.problem } : null; }

  mayManageHome() { const home = this.library.home(); return Boolean(home?.open && !home.here && home.manages); }

  // Starts at once and reports on the row, because a clone can take longer than a request should.
  start(remote, place, to, work, address = null) {
    if (this.jobs.get(remote)?.state === 'cloning') throw new InputError('It is already being installed.', 409);
    this.jobs.set(remote, { place, address, to, state: 'cloning', problem: null });
    const done = work().then(() => { this.jobs.delete(remote); this.sync.schedule(0); }, error => {
      if (!error.status) console.error('Installing a plugin:', error);
      this.jobs.set(remote, { place, address, to, state: 'failed', problem: String(error.message).slice(0, 400) });
    });
    return done;
  }

  // Loads the new version before the old one goes, so one that does not work changes nothing.
  async install(remote, place, { update = false } = {}) {
    const current = (await this.here()).get(pluginId(remote)), other = current ? null : await this.unused(remote);
    if (other?.id) { this.live.connectors.setGlobal(other.id, { enabled: true }); return; }
    if (current && !update) return;
    const folder = await this.installed.fetch(pluginId(remote), place);
    if (current?.path !== folder) await this.plugins.install(folder, { replaces: current?.path ?? null });
    const { id } = this.plugins.entries.find(entry => entry.path === folder);
    if (!this.uses(id)) this.live.connectors.setGlobal(id, { enabled: true });
    this.newest.set(remote, this.installed.commitOf(folder));
    this.installed.tidy(folder);
  }
  // On this device already, but only for another profile.
  async unused(remote) {
    for (const entry of this.plugins.entries) if (await this.sync.remotes.of(entry.path) === remote) return entry;
    return null;
  }

  async add({ address, allow }) {
    const place = repositoryPlace(address), remote = place && remoteOf(place);
    if (!remote) throw new InputError('Paste a Git address, such as https://example.com/team/plugin.git.');
    if (allow !== true) throw new InputError('Confirm that this plugin may run with your permissions.');
    if ((await this.here()).has(pluginId(remote)) || this.stored(pluginId(remote))) throw new InputError(`${nameOf(place)} is already in your Library.`, 409);
    if (this.mayManageHome()) this.start(remote, place, keeperId, () => this.hand(remote, place), address);
    else this.start(remote, place, this.sync.device.id, () => this.install(remote, place), address);
  }
  async hand(remote, place) {
    const { state, problem } = await this.sync.remote().call('repository', { action: 'plugin', remote, place });
    if (state !== 'done') throw new InputError(problem ?? 'It could not be installed there.', 409);
    await this.sync.tick();
  }
  // The other end of hand. The answer waits for the install, so the sender hears what went wrong.
  async receive({ remote, place }) {
    if (!validPlace(place) || remoteOf(place) !== remote) throw new InputError('Unsupported plugin. Update dispatch on both sides.');
    try { await this.install(remote, place); } catch (error) { if (!error.status) throw error; return { state: 'failed', problem: error.message }; }
    await this.level(); this.sync.schedule(0);
    return { state: 'done' };
  }

  async find(id) {
    const local = (await this.here()).get(id), body = this.stored(id), remote = local?.remote ?? body?.remote ?? null;
    if (!local && !body) throw new InputError('This plugin is no longer in the list. Refresh and try again.', 404);
    return { id, local, body, remote, place: local?.remote ? await this.sync.remotes.place(local.path) : body?.place ?? null };
  }
  async act({ action, id, allow }) {
    if (action === 'forget' && this.giveUp(id)) return;
    const found = await this.find(id), { local, remote, place } = found, here = this.sync.device.id;
    if (['bring', 'update', 'send'].includes(action) && !validPlace(place)) throw new InputError('This plugin has no Git address, so only its folder has it.', 409);
    const actions = {
      bring: () => { if (allow !== true) throw new InputError('Confirm that this plugin may run here with your permissions.'); this.start(remote, place, here, () => this.install(remote, place)); },
      update: () => { if (!local) throw new InputError('This plugin is not on this device.', 409); this.start(remote, place, here, () => this.install(remote, place, { update: true })); },
      send: () => { if (!this.mayManageHome()) throw new InputError('This computer may not install plugins there. Open dispatch there and add it.', 403); this.start(remote, place, keeperId, () => this.hand(remote, place)); },
      remove: () => { if (!local) throw new InputError('This plugin is not on this device.', 409); this.plugins.remove(local.connector); },
      forget: () => this.forget(found),
    };
    if (!Object.hasOwn(actions, action)) throw new InputError('Choose what to do with this plugin.');
    await actions[action]();
  }
  giveUp(id) {
    const remote = [...this.jobs.keys()].find(key => pluginId(key) === id);
    if (!remote || this.stored(id)) return false;
    if (this.jobs.get(remote).state === 'cloning') throw new InputError('It is still being installed.', 409);
    return this.jobs.delete(remote);
  }
  forget({ id, local, remote }) {
    if (local || this.sync.records.of('plugin-copy').some(record => record.body.remote === remote)) throw new InputError('Take it off every device first.', 409);
    this.sync.record('plugin', id, { deleted: true });
  }
}

