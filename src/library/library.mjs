import { InputError } from '../engine.mjs';
import { repositoryPlace, validPlace } from '../devices/repositories.mjs';
import { git } from '../local-tools.mjs';
import { keeperId } from '../sync/keeper.mjs';
import { homePath } from '../folders.mjs';
import { readyDelivery } from '../when-ready.mjs';
import { pushBase, unpushed } from './checkouts.mjs';
import { mergeHosts, remoteOf, RepositoryHosts } from './hosts.mjs';
import { LibraryPlugins } from './plugins.mjs';
import { recordId } from './records.mjs';
import { rest } from './resting.mjs';

const askAgainMs = 1500, changeable = { whenReady: ['pull-request', 'push'], trackRemote: [true, false] };
const commandLine = ({ command, args = [], kind }) => command ? [command, ...args].join(' ') : kind;
const linesOf = ({ validation, setup }) => [...setup, ...validation].map(commandLine).filter(Boolean);

// Every repository of the open profile: which devices have it, what waits for its owner, and the few changes made often.
export class Library {
  sending = new Map();
  adding = new Map();
  constructor({ live, sync, copies, servers }) { Object.assign(this, { live, sync, copies, servers, records: sync.repositories, hosts: new RepositoryHosts(live) }); this.plugins = new LibraryPlugins({ library: this }); }

  // The device that keeps the profile is where its repositories belong. A profile that stays on one computer has none.
  home() {
    const { sync } = this;
    if (sync.keeping) return { id: keeperId, name: sync.device.name, here: true, open: true };
    return sync.config ? { id: keeperId, name: sync.placeName(keeperId), here: false, open: sync.mayRunOnServer && !sync.problem, manages: sync.peers?.me?.access?.includes('manage') === true } : null;
  }
  devices() {
    const { sync } = this, home = this.home(), here = { id: sync.device.id, name: home?.here ? sync.device.name : 'This computer', here: true, home: Boolean(home?.here), online: true };
    const others = (sync.peers?.openOn ?? []).filter(device => device.id !== here.id).map(({ id, name, online }) => ({ id, name, here: false, home: false, online: online === true }));
    return [...(home && !home.here ? [{ ...home, home: true, online: home.open }] : []), here, ...others];
  }

  async view() {
    const { sync } = this, here = await this.records.here(), known = new Set(this.devices().map(device => device.id)), copies = Map.groupBy(sync.active ? sync.records.of('copy').filter(record => known.has(record.device) && !record.body.deleted) : [], record => record.body.remote);
    const stored = sync.active ? sync.records.of('repository').filter(record => !record.body.deleted) : [], ids = new Set([...stored.map(record => record.id), ...here.keys()]);
    const used = this.records.lastUsed(), items = await Promise.all([...ids].map(id => this.item(id, here.get(id), { copies, used })));
    items.push(...this.arriving(new Set(items.map(item => item.remote))));
    items.push(...await this.plugins.items());
    const host = this.live.starters.describeHost(null);
    return { home: this.home(), devices: this.devices(), host: host && { name: host.name, permitted: host.permitted, label: host.label }, items: items.sort((a, b) => b.usedAt - a.usedAt || a.name.localeCompare(b.name)) };
  }

  async item(id, local, { copies, used }) {
    const body = this.records.repository(id), project = local?.project, remote = local?.remote ?? body?.remote ?? null, held = copies.get(remote) ?? [], ahead = project ? await unpushed(project) : 0;
    const on = Object.fromEntries(held.map(({ device, body: copy }) => [device, { unpushed: copy.unpushed, waiting: copy.waiting }]));
    if (project) on[this.sync.device.id] = { unpushed: ahead }; else delete on[this.sync.device.id];
    const settings = project ?? body?.settings ?? {}, item = {
      id, name: settings.name, icon: body?.icon ?? (project && this.records.icon(project)), remote, git: project?.git !== false, project: project?.id ?? null, folder: project ? homePath(project.repositoryPath) : null, on,
      usedAt: Math.max(0, ...held.map(record => record.body.usedAt ?? 0), project ? used.get(project.id) ?? 0 : 0),
      delivery: this.delivery(project, settings, held), branch: settings.baseBranch ?? null, commands: linesOf(body?.commands ?? { setup: [], validation: [] }), trackRemote: settings.trackRemote !== false, job: this.job(remote ?? id),
    };
    return { ...item, needs: project ? this.needs(item, project, ahead) : null };
  }
  // One being added has no record until it is cloned, so its row comes from what was asked for.
  arriving(known) {
    for (const remote of this.adding.keys()) if (known.has(remote)) this.adding.delete(remote);
    return [...this.adding].map(([remote, { name, address, to, at }]) => ({
      id: recordId(remote), name, address, icon: null, remote, git: true, project: null, folder: null, on: {}, usedAt: at, delivery: 'pull-request', branch: null, commands: [], trackRemote: true, needs: null,
      job: this.job(remote) ?? { to, state: 'cloning', step: 'Finishing', percent: 100, problem: null },
    }));
  }
  // What it suggests by itself depends on the connections of a device, so one that has it is asked.
  delivery(project, { whenReady }, held) {
    if (project) return readyDelivery(project, this.live.connectorList).delivery;
    const kept = held.find(record => record.device === keeperId) ?? held[0];
    return whenReady && whenReady !== 'suggested' ? whenReady : kept?.body.delivery ?? 'pull-request';
  }
  job(key) {
    const copy = this.copies.jobs.get(key), sent = this.sending.get(key);
    if (sent) return { to: keeperId, ...sent };
    return copy && copy.state !== 'done' ? { to: this.sync.device.id, state: copy.state, step: copy.step, percent: copy.percent, problem: copy.problem } : null;
  }
  // One thing at a time, the one that leaves the owner most exposed first.
  needs({ id, on, git: tracked }, project, ahead) {
    const home = this.home(), waiting = this.records.waiting(id, project);
    if (tracked && home?.open && !home.here && !on[keeperId]) return { kind: 'home' };
    if (ahead) return { kind: 'push', count: ahead };
    return waiting ? { kind: 'commands', key: waiting.key, lines: linesOf(waiting.commands) } : null;
  }

  async find(id) {
    const local = (await this.records.here()).get(id), body = this.records.repository(id);
    if (!local && !body) throw new InputError('This repository is no longer in the list. Refresh and try again.', 404);
    return { id, body, project: local?.project ?? null, remote: local?.remote ?? body?.remote ?? null };
  }
  async offered() {
    const home = this.home(), there = home?.open && !home.here ? [this.sync.remote().call('repository', { action: 'offered' }).catch(() => ({ hosts: [], items: [] }))] : [];
    return mergeHosts(await Promise.all([...there, this.hosts.list()]));
  }
  // A new one goes where the profile is kept. Without a server that takes it, it goes on this device.
  async add({ address }) {
    const place = repositoryPlace(address), remote = place && remoteOf(place), home = this.home();
    if (!remote) throw new InputError('Paste a Git address, such as https://example.com/team/app.git.');
    const wanted = { remote, name: place.path.split('/').at(-1).replace(/\.git$/i, ''), place }, away = Boolean(home?.open && !home.here);
    if (this.records.repository(recordId(remote)) || (await this.records.here()).has(recordId(remote))) throw new InputError(`${wanted.name} is already in your Library.`, 409);
    this.adding.set(remote, { name: wanted.name, address, to: away ? keeperId : this.sync.device.id, at: Date.now() });
    if (away) this.follow(wanted); else await this.clone(wanted);
  }
  async clone(wanted) { return this.copies.begin({ ...wanted, connectors: await this.hosts.connectorsFor(wanted.remote) }); }
  giveUp(id) {
    const remote = [...this.adding.keys()].find(key => recordId(key) === id), job = remote && this.job(remote);
    if (!remote) return false;
    if (job?.state !== 'failed') throw new InputError('It is still being copied.', 409);
    for (const jobs of [this.adding, this.sending, this.copies.jobs]) jobs.delete(remote);
    return true;
  }
  required({ project, body }) {
    if (!project) throw new InputError(`${body.settings.name} is not on this device.`, 409);
    return project;
  }

  async bring(found, { path }) {
    if (found.project) throw new InputError(`${found.project.name} is already on this device.`, 409);
    const { remote, body } = found, wanted = { remote, name: body.settings.name, place: validPlace(body.place) ? body.place : null };
    if (path) await this.copies.use(wanted, path); else this.copies.begin(wanted);
  }
  async remove(found) {
    const project = this.required(found), ahead = await unpushed(project, { now: true });
    if (ahead) throw new InputError(`${project.name} has ${ahead} ${ahead === 1 ? 'change' : 'changes'} only on this device. Push first.`, 409);
    await rest(this.live, project);
    this.copies.jobs.delete(found.remote);
  }
  push(found) { return pushBase(this.live, this.required(found)); }

  async change(found, { key, value }) {
    if (!Object.hasOwn(changeable, key) || !changeable[key].includes(value)) throw new InputError('Choose a setting of this repository.');
    if (found.project) return this.live.settingsRegistry.set(`repository.${key}`, value, { repository: found.project.id });
    this.sync.record('repository', found.id, { ...found.body, settings: { ...found.body.settings, [key]: value } });
  }
  async decide(found, input) {
    if (!await this.records.decide(found.id, this.required(found), { key: input.key, allow: input.allow === true })) throw new InputError('These commands changed. Look at them again.', 409);
  }
  // Only once no device has it any more, so nothing disappears while someone still works on it.
  forget({ id, body, project }) {
    const holders = this.sync.records.of('copy').filter(record => record.body.remote === body?.remote);
    if (project || holders.length) throw new InputError('Take it off every device first.', 409);
    this.sync.record('repository', id, { deleted: true });
  }

  // Hands a repository to the device that keeps the profile: its commits first, then its address.
  async send(found, { create }) {
    const project = this.required(found), home = this.home();
    if (!home || home.here) throw new InputError('This profile is kept on this device.', 409);
    if (!home.open) throw new InputError(`${home.name} cannot be reached, or does not let this computer put things there.`, 409);
    const remote = found.remote ?? await this.publish(project, create === true);
    if (await unpushed(project, { now: true })) await pushBase(this.live, project);
    await this.sync.tick();
    this.follow({ remote, name: project.name, place: await this.sync.remotes.place(project.repositoryPath), allow: this.records.key(project) });
  }
  async publish(project, confirmed) {
    const host = this.live.starters.hostFor(null);
    if (!confirmed || !host) throw new InputError(`${project.name} has no Git address yet, so another device cannot get it.`, 409);
    if (!await git(project.repositoryPath, ['remote', 'get-url', 'origin']).catch(() => null)) await this.live.starters.remotes.publish(host, project);
    this.sync.remotes.forget();
    const remote = await this.sync.remotes.of(project.repositoryPath);
    if (!remote) throw new InputError(`${project.name} still has no address another device can use.`, 409);
    return remote;
  }
  follow(wanted) {
    const { remote } = wanted;
    this.sending.set(remote, { state: 'cloning', step: null, percent: null, problem: null });
    const ask = async () => {
      const job = await this.sync.remote().call('repository', wanted);
      if (job.state === 'done') { this.sending.delete(remote); this.sync.schedule(0); return; }
      this.sending.set(remote, { state: job.state, step: job.step, percent: job.percent, problem: job.problem });
      if (job.state === 'cloning') this.timer = setTimeout(() => ask().catch(failed), askAgainMs).unref();
    };
    const failed = error => this.sending.set(remote, { state: 'failed', problem: error.message });
    return ask().catch(failed);
  }

  // The other end of send. Asked again while it clones, so the answer is always how far it is.
  async receive({ remote, name, place, allow }) {
    if (!validPlace(place) || remoteOf(place) !== remote) throw new InputError('Unsupported repository. Update dispatch on both sides.');
    const known = await this.sync.projectOf(remote), job = this.copies.jobs.get(remote);
    if (known) { this.copies.jobs.delete(remote); this.sync.schedule(0); return { state: 'done' }; }
    if (job?.state === 'failed') { this.copies.jobs.delete(remote); return job; }
    if (typeof allow === 'string') this.records.allowed.set(recordId(remote), allow);
    return this.clone({ remote, name, place });
  }

  async act({ action, id, ...input }) {
    if (input.kind === 'plugin') { await (action === 'add' ? this.plugins.add(input) : this.plugins.act({ action, id, ...input })); this.sync.schedule(0); return this.view(); }
    if (action === 'add') { await this.add(input); return this.view(); }
    const actions = { bring: this.bring, remove: this.remove, push: this.push, change: this.change, commands: this.decide, forget: this.forget, send: this.send };
    if (!Object.hasOwn(actions, action)) throw new InputError('Choose what to do with this repository.');
    if (action !== 'forget' || !this.giveUp(id)) await actions[action].call(this, await this.find(id), input);
    this.sync.schedule(0);
    return this.view();
  }
}

export async function libraryRoute(library, req, path, readBody) {
  if (path === '/api/library/offered' && req.method === 'GET') return [200, await library.offered()];
  if (path !== '/api/library') return;
  if (req.method === 'GET') return [200, await library.view()];
  if (req.method === 'POST') return [200, await library.act(await readBody(req))];
}
