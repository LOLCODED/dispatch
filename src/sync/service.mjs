import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DeviceDetails } from '../devices/details.mjs';
import { rootOf } from '../conversations.mjs';
import { boardEntries } from '../board-state.mjs';
import { chatHome } from '../chat-projects.mjs';
import { InputError } from '../engine.mjs';
import { RepositoryRemotes, shareable, signature, turnBody } from './collect.mjs';
import { hostId, syncVersion } from './host.mjs';
import { ProfileIdentity } from './identity.mjs';
import { ProfileRecords } from './profile.mjs';
import { legacyKinds, RecordStore, validRecord } from './records.mjs';
import { SyncRemote } from './remote.mjs';
import { buildThreads, transcript } from './threads.mjs';

const intervalMs = 5000, slowestMs = 60_000, oldServerMs = 300_000, batch = 50;
const thisComputer = { id: 'here', name: 'This computer' };
const excerpt = (value, limit) => String(value ?? '').slice(0, limit);

// Keeps this computer's copy of a profile level with the server that stores it. A profile kept only here sends nothing,
// and records nothing but the chats it ran on a server.
export class SyncService {
  collected = new Map();
  problem = null;
  syncedAt = null;

  peers = null;

  constructor({ engine, live, summaries, host = false, send, everyMs = intervalMs }) {
    Object.assign(this, { engine, live, summaries, host, send, everyMs, delay: everyMs });
    this.path = join(engine.dataDir, 'sync.json');
    this.records = new RecordStore(engine.store.db);
    this.remotes = new RepositoryRemotes();
    this.config = !host && existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : null;
    this.identity = new ProfileIdentity(engine.store.db);
    this.details = new DeviceDetails(live, this.remotes);
    this.profile = new ProfileRecords({ live, sync: this, remotes: this.remotes });
    live.workflowLimit = policy => this.profile.limitFor(policy);
  }

  get active() { return this.host || Boolean(this.config); }
  get device() {
    if (this.host) return { id: hostId, name: this.live.settingsRegistry.get('devices.name') };
    return this.config ? { id: this.config.deviceId, name: this.config.name } : thisComputer;
  }
  get limit() { return this.live.settingsRegistry.get('devices.runs'); }
  get modern() { return this.host || this.config?.version === syncVersion; }
  // Nothing of this computer's own Home or workflows is sent before it has seen the stored profile's.
  get settled() { return this.host || this.config?.settled === true; }
  sharesWith(origin) { return this.config?.origin === origin; }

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
      if (this.modern && this.settled) await this.profile.collect();
      if (config) { await this.push(); await this.meet(); await this.pull(); }
      if (this.modern) { await this.profile.apply(); if (config && !this.settled) this.remember({ settled: true }); }
      this.workflows = this.modern ? await this.profile.list() : [];
      Object.assign(this, { problem: null, syncedAt: new Date().toISOString(), delay: this.everyMs });
    } catch (error) {
      if (this.config?.token !== config?.token) return;
      this.problem = { message: error.message, revoked: Boolean(error.revoked) };
      this.delay = Math.min(this.delay * 2, slowestMs);
    }
  }

  // Learns who else has this profile open. A server from before version 2 only keeps chats level.
  async meet() {
    if (this.oldServerUntil > Date.now()) return;
    try { this.peers = await this.remote().call('hello', {}); } catch (error) {
      if (!error.unsupported) throw error;
      Object.assign(this, { peers: null, oldServerUntil: Date.now() + oldServerMs });
      return;
    }
    const { me, stored, version } = this.peers;
    if (!stored) await this.remote().call('offer', this.identity.ensure());
    else if (stored.id !== this.identity.current?.id) this.identity.keep(stored);
    // The first contact with a newer server starts over once, to fetch the kinds of record an older version skipped.
    if (this.config.version !== version) this.remember({ version, since: 0 });
    if (this.config.name !== me.name) this.remember({ name: me.name });
  }

  remember(change) {
    this.config = { ...this.config, ...change };
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.config), { mode: 0o600 });
    renameSync(temporary, this.path);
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
      for (const run of entry.chain) byRun.set(run.id, group ? { name: group.name, ticket: group.ticket ?? null, title: group.title ?? null } : null);
    }
    return byRun;
  }

  // A chat another profile sent to this server is not part of the profile stored here, so it stays out of its records.
  belongs(run, byId, tracked) {
    if (run.remote && this.host) return run.remote.stored;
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
    const only = this.modern ? null : legacyKinds, next = () => this.records.unsent(batch, only);
    for (let waiting = next(); waiting.length; waiting = next()) {
      await remote.push(waiting.map(({ kind, id, at, body }) => ({ kind, id, at, body })));
      this.records.markSent(waiting);
    }
  }

  async pull() {
    const remote = this.remote();
    for (let more = true; more;) {
      const page = await remote.changes(this.config.since ?? 0, this.config.version);
      if (!Array.isArray(page.records) || !page.records.every(validRecord) || !Number.isSafeInteger(page.next)) throw new InputError('Unsupported sync records. Update dispatch on both sides.', 502);
      for (const record of page.records) this.records.put(record);
      more = page.more === true && page.next > (this.config.since ?? 0);
      if (page.next !== this.config.since) this.remember({ since: page.next });
    }
  }

  remote() { return new SyncRemote(this.config, this.send); }

  // The server said yes to storing this profile, so everything it already has starts to travel there.
  begin({ origin, token, id, name }) {
    this.records.resend(this.engine.runs.map(run => run.id));
    this.collected.clear();
    this.profile.forget();
    Object.assign(this, { peers: null, oldServerUntil: 0, problem: null });
    this.remember({ origin, token, deviceId: id, name, since: 0 });
    this.shareChoices();
    this.schedule(0);
  }

  // Names, pins and moves made before sharing began come along once.
  shareChoices() {
    for (const [key, item] of Object.entries(this.engine.store.state.board.items)) {
      const run = this.engine.runs.find(candidate => (candidate.taskId ?? candidate.id) === key && !candidate.previousRunId);
      if (run && (item.title || item.pinned)) this.change(run.id, { ...(item.title && { title: item.title }), ...(item.pinned && { pinned: true }) });
    }
  }

  // Keeps the profile only on this computer from now on. An unreachable server cannot prevent that when it is forced,
  // but then this computer has to be removed there by hand.
  async disconnect({ erase = false, force = false } = {}) {
    if (!this.config) throw new InputError('This profile is not stored on a server.', 409);
    const remote = this.remote();
    const erased = erase ? await remote.erase().then(() => true, error => { if (!force) throw error; return false; }) : false;
    const left = await remote.leave(['profile']).then(() => true, error => Boolean(error.revoked));
    this.stopped = false;
    this.config = null;
    rmSync(this.path, { force: true });
    this.records.keepTurns(this.servers?.sentIds() ?? []);
    this.collected.clear();
    this.profile.forget();
    Object.assign(this, { problem: null, syncedAt: null, delay: this.everyMs, peers: null, workflows: [] });
    this.schedule(0);
    return { ...this.status(), left, erased };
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
      home: () => group ? { name: group.name, ticket: group.ticket ?? null, title: group.title ?? null } : null,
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
    if (this.host) return { state: 'server' };
    if (!this.config) return { state: 'local' };
    const { origin, name } = this.config;
    return { state: this.problem ? 'problem' : 'connected', origin, name, syncedAt: this.syncedAt, waiting: this.records.pending, problem: this.problem };
  }

  overview() {
    const threads = this.threads().threads.map(({ latest, ...thread }) => ({ ...thread, latest: { ...latest, here: latest.device === this.device.id } }));
    if (!this.active) return { ...this.status(), ...(threads.length && { threads }) };
    const stored = this.identity.current?.name ?? null;
    return { ...this.status(), threads, stored, device: this.device.id, openOn: this.peers?.openOn ?? [], workflows: this.workflows ?? [] };
  }

  placeName(id) {
    if (id === this.device.id) return this.host ? this.device.name : thisComputer.name;
    if (id === hostId) return this.peers?.server.name ?? 'The server';
    return this.peers?.openOn?.find(item => item.id === id)?.name ?? 'Another computer';
  }
  get mayRunOnServer() { return this.host || Boolean(this.peers?.me.access.includes('run')); }
  projectOf(remote) { return this.profile.portable.project(remote); }

  // In a stored profile the server gives each scheduled time to one place. Null means it could not be asked, so the time stays open.
  async slot(policy, window) {
    const record = this.config && this.modern ? this.profile.recordOf(policy) : null;
    if (this.host) return this.hostSlot(policy, window);
    if (!record) return true;
    try { return (await this.remote().call('slot', { key: `${record.id}:${window}` })).yours; } catch { return null; }
  }
  hostSlot(policy, window) {
    const record = this.profile.recordOf(policy);
    return !record || this.server.slot(this.device, { key: `${record.id}:${window}` }).yours;
  }

  // The turn a server finished for this profile. When that server also stores the profile, its own copy replaces this one.
  keepTurn({ id, body }, { origin, name }) {
    if (!validRecord({ kind: 'turn', id, at: Date.parse(body?.finishedAt), body })) throw new InputError('Unsupported reply from the server. Update dispatch on both sides.', 502);
    const stored = this.sharesWith(origin), device = stored ? hostId : `${hostId}:${origin}`;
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
    return group ? { name: group.name, ticket: group.ticket ?? null, title: group.title ?? null } : null;
  }
  async repositoryFor(projectId, threadId) {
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
    const wanted = new Map(turns.flatMap(turn => turn.repositories ?? []).map(item => [item.remote ?? item.name, item]));
    const known = await Promise.all(this.live.projects.map(async project => ({ project, remote: await this.remotes.of(project.repositoryPath) })));
    return [...wanted.values()].map(({ name, remote }) => ({ name, remote, path: remote && known.find(item => item.remote === remote)?.project.repositoryPath || null }));
  }
}
