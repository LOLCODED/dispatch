import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardEntries } from '../board-state.mjs';
import { chatHome } from '../chat-projects.mjs';
import { InputError } from '../engine.mjs';
import { hostOrigin } from '../host-access.mjs';
import { RepositoryRemotes, shareable, signature, turnBody } from './collect.mjs';
import { RecordStore, validRecord } from './records.mjs';
import { SyncRemote } from './remote.mjs';
import { buildThreads, transcript } from './threads.mjs';

const intervalMs = 5000, slowestMs = 60_000, batch = 50, hostDevice = { id: 'server', name: 'server' };
const excerpt = (value, limit) => String(value ?? '').slice(0, limit);

// Keeps this device's finished turns level with one server. Without a connection it reads, stores and sends nothing.
export class SyncService {
  collected = new Map();
  problem = null;
  syncedAt = null;

  constructor({ engine, live, summaries, host = false, send, everyMs = intervalMs }) {
    Object.assign(this, { engine, live, summaries, host, send, everyMs, delay: everyMs });
    this.path = join(engine.dataDir, 'sync.json');
    this.records = new RecordStore(engine.store.db);
    this.remotes = new RepositoryRemotes();
    this.config = !host && existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : null;
  }

  get active() { return this.host || Boolean(this.config); }
  get device() { return this.host ? hostDevice : { id: this.config.deviceId, name: this.config.name }; }

  start() { this.schedule(0); }
  stop() { this.stopped = true; clearTimeout(this.timer); }
  schedule(after = this.delay) {
    clearTimeout(this.timer);
    if (this.stopped || !this.active) return;
    this.timer = setTimeout(() => this.tick().finally(() => this.schedule()), after);
    this.timer.unref();
  }

  tick() { return this.running ??= this.sync().finally(() => { this.running = null; }); }

  async sync() {
    if (!this.active) return;
    const config = this.config;
    try {
      await this.collect();
      if (config) { await this.push(); await this.pull(); }
      Object.assign(this, { problem: null, syncedAt: new Date().toISOString(), delay: this.everyMs });
    } catch (error) {
      if (this.config !== config) return;
      this.problem = { message: error.message, revoked: Boolean(error.revoked) };
      this.delay = Math.min(this.delay * 2, slowestMs);
    }
  }

  remember(change) {
    this.config = { ...this.config, ...change };
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.config), { mode: 0o600 });
    renameSync(temporary, this.path);
  }

  record(kind, id, body) {
    const at = Math.max(Date.now(), (this.records.get(kind, id)?.at ?? 0) + 1);
    this.records.put({ kind, id, at, body, device: this.device.id, deviceName: this.device.name }, { unsent: !this.host });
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

  async collect() {
    const { runs } = this.engine, changed = runs.filter(run => shareable(run) && this.collected.get(run.id) !== signature(run));
    if (!changed.length) return;
    const projects = this.projectsByRun();
    for (const run of changed) {
      const mark = signature(run), stored = this.records.get('turn', run.id);
      const body = await turnBody(run, { runs, projects: this.live.projects, project: stored?.body.project ?? projects.get(run.id) ?? null, remotes: this.remotes });
      if (!this.active) return;
      if (JSON.stringify(stored?.body) !== JSON.stringify(body)) this.record('turn', run.id, body);
      this.collected.set(run.id, mark);
    }
  }

  async push() {
    const remote = this.remote();
    for (let waiting = this.records.unsent(batch); waiting.length; waiting = this.records.unsent(batch)) {
      await remote.push(waiting.map(({ kind, id, at, body }) => ({ kind, id, at, body })));
      this.records.markSent(waiting);
    }
  }

  async pull() {
    const remote = this.remote();
    for (let more = true; more;) {
      const page = await remote.changes(this.config.since ?? 0);
      if (!Array.isArray(page.records) || !page.records.every(validRecord) || !Number.isSafeInteger(page.next)) throw new InputError('Unsupported sync records. Update dispatch on both sides.', 502);
      for (const record of page.records) this.records.put(record);
      more = page.more === true && page.next > (this.config.since ?? 0);
      if (page.next !== this.config.since) this.remember({ since: page.next });
    }
  }

  remote() { return new SyncRemote(this.config, this.send); }

  async connect({ origin, code, name }) {
    if (this.host) throw new InputError('This is the server. Connect your other devices to it.');
    if (this.config) throw new InputError('Stop sharing this profile first.', 409);
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 60) throw new InputError('Name this device, up to 60 characters.');
    let address;
    try { address = hostOrigin(origin).origin; } catch (error) { throw new InputError(error.message); }
    const { id, token } = await new SyncRemote({ origin: address }, this.send).pair({ code: String(code ?? '').trim(), name: label });
    this.records.clear();
    this.collected.clear();
    this.remember({ origin: address, token, deviceId: id, name: label, since: 0 });
    this.shareChoices();
    this.schedule(0);
    return this.status();
  }

  // Names, pins and moves made before sharing began come along once.
  shareChoices() {
    for (const [key, item] of Object.entries(this.engine.store.state.board.items)) {
      const run = this.engine.runs.find(candidate => (candidate.taskId ?? candidate.id) === key && !candidate.previousRunId);
      if (run && (item.title || item.pinned)) this.change(run.id, { ...(item.title && { title: item.title }), ...(item.pinned && { pinned: true }) });
    }
  }

  async disconnect({ erase = false } = {}) {
    if (!this.config) throw new InputError('This profile is not shared.', 409);
    const remote = this.remote();
    if (erase) await remote.erase();
    await remote.leave().catch(() => {});
    this.stopped = false;
    clearTimeout(this.timer);
    this.config = null;
    rmSync(this.path, { force: true });
    this.records.clear();
    this.collected.clear();
    Object.assign(this, { problem: null, syncedAt: null, delay: this.everyMs });
    return this.status();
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

  threadOfRun(runId) { return this.active ? this.threads().threads.find(thread => thread.turnIds.includes(runId)) ?? null : null; }

  change(threadId, change) {
    const current = this.records.get('chat', threadId)?.body ?? {};
    this.record('chat', threadId, { ...current, ...change });
  }

  // A change made in the sidebar reaches the other devices as an explicit choice, never as a guess from this device's state.
  boardChanged({ key, item, changed }) {
    if (!this.active || !changed?.length) return;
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
    if (!this.active || !words) return [];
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
    if (!this.active) return this.status();
    const threads = this.threads().threads.map(({ latest, ...thread }) => ({ ...thread, latest: { ...latest, here: latest.device === this.device.id } }));
    return { ...this.status(), threads };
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
