import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { appProfiles } from '../devices/app-profiles.mjs';
import { DeviceDetails } from '../devices/details.mjs';
import { writePrivate } from '../shared-file.mjs';
import { rootOf } from '../conversations.mjs';
import { boardEntries } from '../board-state.mjs';
import { chatHome } from '../chat-projects.mjs';
import { InputError } from '../engine.mjs';
import { RepositoryRemotes, shareable, signature, turnBody } from './collect.mjs';
import { keeperId } from './keeper.mjs';
import { ProfileIdentity } from './identity.mjs';
import { ProfileRecords } from './profile.mjs';
import { LibraryRecords } from '../library/records.mjs';
import { RecordStore, recordMark, validRecord } from './records.mjs';
import { SyncRemote } from './remote.mjs';
import { buildThreads, transcript } from './threads.mjs';

const intervalMs = 5000, slowestMs = 60_000, batch = 50, slowestRounds = 50, aheadMs = 300_000;
const elsewhere = 'elsewhere:';
const thisComputer = { id: 'here', name: 'This computer' };
const projectReference = ({ id, name, ticket, title }) => ({ id, name, ticket: ticket ?? null, title: title ?? null });
const excerpt = (value, limit) => String(value ?? '').slice(0, limit);

// Keeps this computer's copy of a profile level with the device that keeps it, or gathers what others need when this one
// does. A profile nobody else opens sends nothing, and records nothing but the chats it ran elsewhere.
export class SyncService {
  collected = new Map();
  problem = null;
  synced = false;

  peers = null;

  constructor({ engine, live, summaries, thisDevice, send, everyMs = intervalMs }) {
    Object.assign(this, { engine, live, summaries, thisDevice, send, everyMs, delay: everyMs });
    this.path = join(engine.dataDir, 'sync.json');
    this.records = new RecordStore(engine.store.db);
    this.remotes = new RepositoryRemotes();
    this.config = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : null;
    this.identity = new ProfileIdentity(engine.store.db);
    this.details = new DeviceDetails(live, this.remotes);
    this.profile = new ProfileRecords({ live, sync: this, remotes: this.remotes });
    this.repositories = new LibraryRecords({ live, sync: this });
    live.remotesChanged = () => this.remotes.forget();
    live.workflowLimit = policy => this.profile.limitFor(policy);
  }

  get keeping() { return !this.config && this.identity.keeping; }
  get active() { return this.keeping || Boolean(this.config); }
  get device() {
    if (this.keeping) return { id: keeperId, name: this.thisDevice.name };
    return this.config ? { id: this.config.deviceId, name: this.config.name } : thisComputer;
  }
  get limit() { return this.thisDevice.runs; }
  // Nothing of this computer's own Home or workflows is sent before it has seen what the profile already has.
  get settled() { return this.keeping || this.config?.settled === true; }
  sharesWith(origin) { return Boolean(origin) && this.config?.origin === origin; }

  // From the first time another device opens this profile, this one gathers its chats for it.
  keep() {
    if (this.config) throw new InputError('This profile is now kept on another device.', 409);
    if (this.identity.keeping) return;
    this.records.rehome(new Map([[thisComputer.id, keeperId]]), { own: keeperId });
    this.identity.keeping = true;
    this.schedule(0);
  }

  start() { this.schedule(0); }
  stop() { this.stopped = true; clearTimeout(this.timer); }
  schedule(after = this.delay) {
    clearTimeout(this.timer);
    if (this.stopped || !this.active && !this.records.any) return;
    this.timer = setTimeout(() => this.tick().finally(() => this.schedule()), after);
    this.timer.unref();
  }

  tick() { return this.running ??= this.sync().finally(() => { this.running = null; }); }

  async sync() {
    const { config } = this;
    try {
      await this.collect();
      if (this.settled) { await this.profile.collect(); await this.levelLibrary(); }
      if (config) { await this.meet(); await this.push(); await this.pull(); }
      if (this.active) { await this.profile.apply(); await this.levelLibrary(); }
      if (config && !this.settled) this.remember({ settled: true });
      this.workflows = this.active ? await this.profile.list() : [];
      Object.assign(this, { problem: null, synced: true, delay: this.everyMs });
    } catch (error) {
      if (this.config?.origin !== config?.origin) return;
      this.problem = { message: error.message, revoked: Boolean(error.revoked) };
      this.delay = Math.min(this.delay * 2, slowestMs, this.everyMs * slowestRounds);
    }
  }

  async levelLibrary() {
    await this.repositories.level();
    await this.library?.plugins.level().catch(error => console.error('Plugins:', error.message));
  }

  // Learns who else has this profile open, and what this computer is called there.
  async meet() {
    this.peers = await this.remote().call('meet', {});
    const { me, stored } = this.peers;
    if (stored.id !== this.identity.current?.id) this.identity.keep(stored);
    if (this.config.deviceId !== me.id) { this.records.rehome(new Map([[this.config.deviceId, me.id]]), { own: me.id, resend: true }); this.remember({ deviceId: me.id }); }
    if (this.config.name !== me.name) this.remember({ name: me.name });
  }

  remember(change) {
    this.config = { ...this.config, ...change };
    writePrivate(this.path, this.config);
  }

  record(kind, id, body) {
    const at = Math.max(Date.now(), (this.records.get(kind, id)?.at ?? 0) + 1);
    this.records.put({ kind, id, at, body, device: this.device.id, deviceName: this.device.name }, { unsent: Boolean(this.config) });
  }

  projectsByRun() {
    const runs = this.summaries(), groups = this.live.settingsRegistry.get('desktop.workspaces') ?? [], homeProjectId = this.live.homeProject()?.id;
    const context = { groups, homeProjectId, projects: this.live.projects.filter(project => project.id !== homeProjectId) };
    const byRun = new Map();
    for (const entry of boardEntries({ runs, board: this.engine.store.state.board }).filter(item => item.latest)) {
      const group = groups.find(item => item.id === chatHome(entry, context));
      for (const run of entry.chain) byRun.set(run.id, group ? projectReference(group) : null);
    }
    return byRun;
  }

  // A chat another profile sent to this device is not part of this one, so it stays out of its records.
  belongs(run, byId, tracked) {
    if (run.remote) return run.remote.stored;
    if (this.active) return true;
    const root = rootOf(run, byId);
    return tracked.has(root.shared?.chatId ?? root.id);
  }

  async collect(extra = []) {
    const { runs } = this.engine, byId = new Map(runs.map(run => [run.id, run])), tracked = this.active ? null : new Set([...this.records.of('turn').map(record => record.body.chat), ...extra]);
    if (tracked && !tracked.size) return;
    const changed = runs.filter(run => shareable(run) && this.belongs(run, byId, tracked) && this.collected.get(run.id) !== signature(run));
    if (!changed.length) return;
    const projects = this.projectsByRun();
    for (const run of changed) {
      const mark = signature(run), stored = this.records.get('turn', run.id);
      const body = await turnBody(run, { runs, projects: this.live.projects, project: stored?.body.project ?? run.remote?.project ?? projects.get(run.id) ?? null, remotes: this.remotes });
      if (JSON.stringify(stored?.body) !== JSON.stringify(body)) this.record('turn', run.id, body);
      this.collected.set(run.id, mark);
    }
  }

  async push() {
    const remote = this.remote();
    const next = () => this.records.unsent(batch);
    this.records.correctFuture(Date.now(), aheadMs);
    for (let waiting = next(); waiting.length; waiting = next()) {
      const fits = waiting.filter(validRecord);
      if (fits.length < waiting.length) console.error('Kept only here, because it is too large to share:', waiting.filter(record => !fits.includes(record)).map(({ kind, id }) => `${kind} ${id}`).join(', '));
      const { last } = fits.length ? await remote.push(fits.map(({ kind, id, at, body, device, deviceName }) => ({ kind, id, at, body, ...(device !== this.device.id && { by: deviceName }) }))) : {};
      this.records.markSent(waiting);
      if (last) this.remember({ sent: last });
    }
  }

  async pull() {
    const remote = this.remote();
    for (let more = true; more;) {
      const page = await remote.changes(this.config.since ?? 0, this.config.seen, this.config.sent);
      if (!Array.isArray(page.records) || !page.records.every(validRecord) || !Number.isSafeInteger(page.next)) throw new InputError('Unsupported sync records. Update dispatch on both sides.', 502);
      if (page.rewound === true) { this.records.resend(this.device.id); this.remember({ since: 0, seen: null, sent: null }); return this.schedule(0); }
      for (const record of page.records) this.records.put(record);
      more = page.more === true && page.next > (this.config.since ?? 0);
      if (page.next !== this.config.since) this.remember({ since: page.next, seen: page.records.length ? recordMark(page.records.at(-1)) : this.config.seen });
    }
  }

  // The device that keeps this profile was connected again at another address.
  followMoved(origin, was) { if (this.config && was.includes(this.config.origin)) { this.remember({ origin }); this.schedule(0); } }

  remote() {
    const { origin, profile } = this.config, server = this.servers.find(origin);
    if (!server) throw Object.assign(new InputError(`This computer is no longer connected to ${new URL(origin).host}.`, 409), { revoked: true });
    return new SyncRemote({ origin: server.origin, token: server.token, profile }, this.send);
  }

  // Opens a profile another device keeps, or hands this one over to it. Either way everything here travels there.
  begin({ origin, profile }) {
    const { id, name } = this.servers.find(origin), own = this.device.id;
    this.records.rehome(new Map([[own, id]]), { own: id, resend: true, moved: true });
    this.collected.clear();
    Object.assign(this, { peers: null, problem: null });
    this.identity.keeping = false;
    this.config = null;
    this.remember({ origin, profile, deviceId: id, name, since: 0 });
    if (own === thisComputer.id) this.shareChoices();
    this.schedule(0);
  }

  // Names, pins and moves made before sharing began come along once.
  shareChoices() {
    for (const [key, item] of Object.entries(this.engine.store.state.board.items)) {
      const run = this.engine.runs.find(candidate => (candidate.taskId ?? candidate.id) === key && !candidate.previousRunId);
      if (run && (item.title || item.pinned)) this.change(run.id, { ...(item.title && { title: item.title }), ...(item.pinned && { pinned: true }) });
    }
  }

  // Everything has to be level before a profile changes place, or something would be left behind.
  async level() {
    await this.tick();
    if (this.problem && !this.problem.revoked) throw new InputError(`This profile is not up to date yet: ${this.problem.message}`, 409);
    if (!this.problem && this.records.pending) throw new InputError('This profile still has changes to send. Try again in a moment.', 409);
  }

  async moveTo(server) {
    if (this.config?.origin === server.origin) return this.status();
    if (this.servers.rows().length) throw new InputError('Wait until the chats running on other devices are over, or stop them.', 409);
    if (this.config) await this.moveHere();
    const name = appProfiles(this.engine.dataDir).find(profile => profile.current)?.name ?? 'Profile', identity = this.identity.ensure(name);
    const { profile } = await this.servers.remote(server).call('take', { id: identity.id, name });
    this.begin({ origin: server.origin, profile });
    return this.status();
  }

  // The other device sets its copy apart when this one may manage it. If it no longer answers to this computer at all, the
  // copy here simply becomes the profile.
  async moveHere() {
    if (!this.config) return this.status();
    if (this.servers.rows().length) throw new InputError('Wait until the chats running on other devices are over, or stop them.', 409);
    await this.level();
    const { origin, deviceId } = this.config, gone = Boolean(this.problem?.revoked);
    if (!gone && this.peers.me.access.includes('manage')) await this.remote().call('release', {});
    this.records.rehome(new Map([[keeperId, `${keeperId}:${origin}`], [deviceId, keeperId]]), { own: keeperId, moved: true });
    this.detach();
    this.identity.keeping = true;
    this.schedule(0);
    return this.status();
  }
  detach() {
    this.config = null;
    rmSync(this.path, { force: true });
    this.collected.clear();
    Object.assign(this, { problem: null, synced: false, delay: this.everyMs, peers: null });
  }

  // Before this copy is deleted. A device that is off cannot prevent that when it is forced.
  async disconnect({ erase = false, force = false } = {}) {
    if (!this.config) throw new InputError('This profile is kept on this computer.', 409);
    const erased = erase ? await Promise.resolve().then(() => this.remote().erase()).then(() => true, error => { if (!force) throw error; return false; }) : false;
    this.detach();
    return { ...this.status(), left: true, erased };
  }

  threads() {
    if (this.view?.revision !== this.records.revision) {
      const records = this.records.all();
      this.view = { revision: this.records.revision, records, threads: buildThreads(records) };
    }
    return this.view;
  }

  thread(id) {
    const { threads, records } = this.threads(), thread = threads.find(item => item.id === id || item.turnIds.includes(id));
    if (!thread) throw new InputError('This chat is not on this device yet.', 404);
    return { thread, turns: transcript(records, thread) };
  }

  threadOfRun(runId) { return this.threads().threads.find(thread => thread.turnIds.includes(runId)) ?? null; }

  change(threadId, change) {
    const current = this.records.get('chat', threadId)?.body ?? {};
    this.record('chat', threadId, { ...current, ...change });
  }

  // A change made in the sidebar reaches the other devices as an explicit choice, never as a guess from this device's state.
  boardChanged({ key, item, changed }) {
    if (!changed?.length) return;
    const run = this.engine.runs.find(candidate => (candidate.taskId ?? candidate.id) === key), thread = run && this.threadOfRun(run.id);
    if (!thread) return;
    const groups = this.live.settingsRegistry.get('desktop.workspaces') ?? [], group = groups.find(candidate => candidate.id === item.home);
    const values = {
      title: () => item.title ?? null, pinned: () => Boolean(item.pinned), settled: () => item.done ? thread.latest.id : null,
      home: () => group ? projectReference(group) : null,
    };
    const change = Object.fromEntries(changed.map(field => [field === 'home' ? 'project' : field, values[field]()]));
    this.change(thread.id, change);
    this.schedule(0);
  }

  search(query) {
    const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
    if (!words) return [];
    const here = new Set(this.engine.runs.map(run => run.id));
    return this.threads().records.filter(record => record.kind === 'turn' && !here.has(record.id)).flatMap(({ id, body }) => {
      const text = `${body.request}\n${body.answer}`, lower = text.toLowerCase(), at = lower.indexOf(words[0]);
      if (at < 0 || !words.every(word => lower.includes(word))) return [];
      const from = Math.max(0, at - 60), end = at + words[0].length;
      return [{ id, title: body.title, excerpt: `${from ? '…' : ''}${text.slice(from, at)}\u0001${text.slice(at, end)}\u0002${text.slice(end, end + 80)}…` }];
    }).slice(0, 30);
  }

  status() {
    if (!this.config) return { state: this.keeping ? 'kept' : 'local' };
    const { origin, name } = this.config;
    return { state: this.problem ? 'problem' : 'connected', origin, name, synced: this.synced, waiting: this.records.pending, problem: this.problem };
  }

  overview() {
    const threads = this.threads().threads.map(({ latest, ...thread }) => ({ ...thread, latest: { ...latest, here: latest.device === this.device.id } }));
    if (!this.active) return { ...this.status(), ...(threads.length && { threads }) };
    const stored = this.identity.current?.name ?? null;
    return { ...this.status(), threads, repositories: this.placedRepositories(), ...(this.config && { marks: this.servers?.marks }), stored, device: this.device.id, openOn: this.peers?.openOn ?? [], workflows: this.workflows ?? [] };
  }

  placeName(id) {
    if (id === this.device.id) return this.keeping ? this.device.name : thisComputer.name;
    if (id === keeperId) return this.peers?.server.name ?? 'The device that keeps it';
    return this.peers?.openOn?.find(item => item.id === id)?.name ?? 'Another computer';
  }
  get mayRunOnServer() { return this.keeping || Boolean(this.peers?.me.access.includes('run')); }
  projectOf(remote) { return this.profile.portable.project(remote); }

  // The device that keeps a profile gives each scheduled time to one place. Null means it could not be asked, so the time stays open.
  async slot(policy, window) {
    const record = this.config ? this.profile.recordOf(policy) : null;
    if (this.keeping) return this.ownSlot(policy, window);
    if (!record) return true;
    try { return (await this.remote().call('slot', { key: `${record.id}:${window}` })).yours; } catch { return null; }
  }
  ownSlot(policy, window) {
    const record = this.profile.recordOf(policy);
    return !record || this.keeper.slot(this.device, { key: `${record.id}:${window}` }).yours;
  }

  // The turn another device finished for this profile. When that device also keeps the profile, its own copy replaces this one.
  keepTurn({ id, body }, { origin, name }) {
    if (!validRecord({ kind: 'turn', id, at: Date.parse(body?.finishedAt), body })) throw new InputError('Unsupported reply from that device. Update dispatch on both sides.', 502);
    const stored = this.sharesWith(origin), device = stored ? keeperId : `${keeperId}:${origin}`;
    this.records.put({ kind: 'turn', id, at: Date.parse(body.finishedAt), body, device, deviceName: name }, { unsent: Boolean(this.config) && !stored });
    this.schedule(0);
  }

  // What a server needs to carry on a chat: this one chat's own words, and nothing about the rest of the profile.
  async contextFor(id) {
    const { runs } = this.engine, byId = new Map(runs.map(run => [run.id, run])), known = this.threads().threads.find(thread => thread.id === id || thread.turnIds.includes(id));
    const own = runs.find(run => run.id === id || known?.turnIds.includes(run.id)), root = own && rootOf(own, byId);
    await this.collect(root ? [root.shared?.chatId ?? root.id] : []);
    const { thread } = this.thread(known?.id ?? id), { chatId, previous, title, context } = await this.continuation(thread.id);
    const portable = context.map(item => item.state ? { state: { ...item.state, repositories: item.state.repositories.map(({ name }) => ({ name })) } } : item);
    return { thread: thread.id, title, context: { chatId, previous, title, context: portable } };
  }
  groupFor(workspaceId) {
    const group = this.profile.portable.groups.find(item => item.id === workspaceId);
    return group ? projectReference(group) : null;
  }
  // Where a device of this profile is reached, or null for one that is not a server.
  originOf(device) { return device === keeperId ? this.config?.origin ?? null : device?.startsWith(`${keeperId}:`) ? device.slice(keeperId.length + 1) : null; }
  // Repositories of the profile that a server has, so a chat about one can start there without a copy on this device.
  placedRepositories() {
    const copies = Map.groupBy(this.records.of('copy').filter(record => !record.body.deleted), record => record.body.remote);
    return this.records.of('repository').filter(({ body }) => !body.deleted).map(({ id, body: { remote, settings } }) => ({ id: elsewhere + id, name: settings.name, remote, origins: (copies.get(remote) ?? []).map(copy => this.originOf(copy.device)).filter(Boolean) })).filter(item => item.origins.length);
  }
  async repositoryFor(projectId, threadId) {
    if (projectId?.startsWith(elsewhere)) {
      const body = this.repositories.repository(projectId.slice(elsewhere.length));
      if (!body) throw new InputError('That repository is no longer in this profile.', 409);
      return { name: body.settings.name, remote: body.remote, place: body.place };
    }
    const project = projectId && projectId !== 'auto' && this.live.projects.find(item => item.id === projectId);
    if (project) return { name: project.name, remote: await this.remotes.of(project.repositoryPath), place: await this.remotes.place(project.repositoryPath) };
    const known = threadId && (this.thread(threadId).turns.at(-1).repositories ?? []).find(item => item.remote);
    if (!known) return null;
    const here = await this.projectOf(known.remote);
    return { ...known, place: here ? await this.remotes.place(here.repositoryPath) : null };
  }

  // Recent turns only, as data: native sessions are tied to the account that ran them.
  async continuation(threadId) {
    const { thread, turns } = this.thread(threadId), last = turns.at(-1), local = await this.localRepositories(turns);
    const recent = turns.slice(-4), first = turns[0];
    const context = [...(recent.includes(first) ? [] : [{ request: excerpt(first.request, 3000) }]), ...recent.map(turn => ({ request: excerpt(turn.request, 2000), answer: excerpt(turn.answer, turn === last ? 6000 : 2000) }))];
    const state = { ranOn: last.deviceName, files: last.files, branch: last.branch, commit: last.commit, changesAvailableHere: !last.commit || last.pushed, pullRequest: last.pr?.url ?? null, repositories: local.map(({ name, path }) => ({ name, path })) };
    return { chatId: thread.chat, previous: last.id, title: thread.title, context: [...context, { state }] };
  }

  async localRepositories(turns) {
    const wanted = new Map();
    for (const item of turns.flatMap(turn => turn.repositories ?? [])) wanted.set(item.remote ?? item.name, { ...item, place: item.place ?? wanted.get(item.remote)?.place ?? null });
    const known = await Promise.all(this.live.projects.map(async project => ({ project, remote: await this.remotes.of(project.repositoryPath) })));
    return [...wanted.values()].map(({ name, remote, place }) => ({ name, remote, place, path: remote && known.find(item => item.remote === remote)?.project.repositoryPath || null }));
  }
  async remotesByProject() {
    const found = await Promise.all(this.live.projects.map(async ({ id, repositoryPath }) => [id, await this.remotes.of(repositoryPath)]));
    return Object.fromEntries(found.filter(([, remote]) => remote));
  }
}
