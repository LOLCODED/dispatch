import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { InputError } from '../engine.mjs';
import { redact } from '../redact.mjs';
import { withLock, writePrivate } from '../shared-file.mjs';
import { syncVersion } from '../sync/keeper.mjs';
import { SyncRemote } from '../sync/remote.mjs';
import { appProfiles, serversPath } from './app-profiles.mjs';
import { Rounds } from './rounds.mjs';

const intervalMs = 5000, activeMs = 1500, slowestMs = 20_000, missesAllowed = 4, asksAtOnce = 200, againMs = 300, steerMs = 30_000, clockMs = 2000, asleepMs = 10_000, slowestRounds = 50;
const read = row => row && { ...row, uncertain: Boolean(row.uncertain), body: JSON.parse(row.body), progress: row.progress ? JSON.parse(row.progress) : null };
// What a device answers decides what is shown and stopped here, so one that makes no sense is never taken in.
function understood(answer) {
  const { version, me, server, profiles } = answer ?? {}, same = version === syncVersion;
  if (Number.isSafeInteger(version) && (!same || Array.isArray(me?.access) && typeof server?.name === 'string' && Array.isArray(profiles))) return answer;
  throw Object.assign(new InputError('That device gave an unexpected reply.', 502), { unclear: true });
}
const over = phase => ['done', 'failed'].includes(phase);

// The devices this computer is connected to, and the chats it sent there. A chat for a device it cannot reach waits here.
export class Servers {
  known = new Map();
  // How often in a row a device answered without a chat it was sent.
  unknownThere = new Map();
  others = [];
  // What needs someone or is unread on the device that keeps this profile, by turn.
  marks = {};
  constructor({ engine, sync, send, everyMs = intervalMs, path = serversPath(engine.dataDir) }) {
    Object.assign(this, { engine, sync, send, everyMs, path });
    this.rounds = new Rounds({ keys: () => this.list().map(({ origin }) => origin), visit: origin => this.visit(origin), pace: (origin, before) => this.pace(origin, before) });
    const { db } = engine.store;
    db.exec(`CREATE TABLE IF NOT EXISTS sent_chats (id TEXT PRIMARY KEY, origin TEXT NOT NULL, state TEXT NOT NULL, uncertain INTEGER NOT NULL DEFAULT 0, thread TEXT, body TEXT NOT NULL,
      progress TEXT, createdAt INTEGER NOT NULL)`);
    this.one = db.prepare('SELECT * FROM sent_chats WHERE id=?');
    this.openRows = db.prepare("SELECT * FROM sent_chats WHERE state IN ('waiting','sent','stopping') ORDER BY createdAt");
    this.recentRows = db.prepare("SELECT * FROM sent_chats WHERE state IN ('waiting','sent','stopping') OR state='failed' AND createdAt>? ORDER BY createdAt");
    this.insert = db.prepare("INSERT INTO sent_chats (id, origin, state, thread, body, createdAt) VALUES (?,?,'waiting',?,?,?)");
    this.write = db.prepare('UPDATE sent_chats SET origin=?, state=?, uncertain=?, body=?, progress=? WHERE id=?');
    this.allIds = db.prepare('SELECT id FROM sent_chats');
    this.remove = db.prepare('DELETE FROM sent_chats WHERE id=?');
  }

  list() { return existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : []; }
  // A device that got another address is still found by the one it had.
  find(origin) { const servers = this.list(); return servers.find(server => server.origin === origin) ?? servers.find(({ was }) => was?.includes(origin)) ?? null; }
  edit(change) { withLock(this.path, () => writePrivate(this.path, change(this.list()))); }
  async add({ origin, token, id, name }) {
    const before = this.find(origin);
    this.edit(list => [...list.filter(item => item.origin !== origin), { origin, token, id, name, server: before?.server ?? null, last: before?.last }]);
    this.known.delete(origin);
    await this.meet(this.find(origin));
    await this.recognise(origin).catch(error => console.error('A device at a new address:', error.message));
    this.schedule(0);
  }

  // Ends the connection for every profile on this computer. What is on that device stays there.
  async forget(origin) {
    const server = this.find(origin);
    if (!server) throw new InputError('Choose one of your devices.', 404);
    if (this.rows().some(row => row.origin === origin)) throw new InputError('Stop or move the chats on this device first.', 409);
    if (this.sync.config?.origin === origin && this.sync.records.pending && !this.known.get(origin)?.revoked) throw new InputError('Changes in this profile have not reached that device yet. Wait until it answers, then try again.', 409);
    const left = await this.remote(server).call('leave', {}).then(() => true, error => Boolean(error.revoked));
    this.edit(list => list.filter(item => item.origin !== origin));
    this.known.delete(origin);
    this.made?.forget(origin);
    return { left };
  }

  // A chat of a profile that device keeps runs inside that profile there. Any other names no profile.
  remote(server) { return new SyncRemote({ origin: server.origin, token: server.token, profile: this.sync.sharesWith(server.origin) ? this.sync.config.profile : undefined }, this.send); }
  sentIds() { return this.allIds.all().map(row => row.id); }
  rows() { return this.openRows.all().map(read); }
  row(id) { return read(this.one.get(id)); }
  put(row) { this.write.run(row.origin, row.state, row.uncertain ? 1 : 0, JSON.stringify(row.body), row.progress && JSON.stringify(row.progress), row.id); }

  start() { this.started = true; this.schedule(0); this.clock = setInterval(() => this.watchSleep(), clockMs).unref(); }
  stop() { this.rounds.stop(); clearInterval(this.clock); }
  schedule(after) { this.rounds.schedule(after); }

  async visit(origin) {
    const server = this.find(origin);
    this.others = this.others.filter(item => this.find(item.origin));
    if (server) { this.followMoved(server); await this.meet(server); }
  }
  pace(origin, before) {
    const { online = false, problem = null } = this.known.get(origin) ?? {}, busy = this.rows().some(row => row.origin === origin) || this.others.some(item => item.origin === origin) || Boolean(this.sync.sharesWith(origin) && this.runs.own.views().length);
    if (online) return problem || busy ? Math.min(activeMs, this.everyMs) : this.everyMs;
    return Math.min(Math.max(before, this.everyMs) * 2, slowestMs, this.everyMs * slowestRounds);
  }
  // Time that passed without this clock running means that this computer slept. Everything it knew about the others is old.
  watchSleep(now = Date.now()) {
    const slept = now - (this.lastTick ?? now) > asleepMs;
    this.lastTick = now;
    if (slept) { this.schedule(0); this.sync.schedule(0); }
  }
  // A device that asks something here is on, whatever was known about it.
  heard(device) {
    const server = device && this.list().find(({ last }) => last?.device === device);
    if (server && !this.known.get(server.origin)?.online) this.rounds.plan(server.origin, 0);
  }

  // A device connected again at another address is the same device. What it was sent, and the profile it keeps, stay with it.
  async recognise(origin) {
    const server = this.find(origin), { device } = server.last ?? {}, before = device && this.list().find(item => item.origin !== origin && item.last?.device === device);
    if (!before) return;
    const { id } = await this.remote(server).call('inherit', { token: before.token });
    this.edit(list => list.filter(item => item.origin !== before.origin).map(item => item.origin === origin ? { ...item, id, was: [...before.was ?? [], before.origin] } : item));
    this.known.delete(before.origin);
    this.followMoved(this.find(origin));
    await this.meet(this.find(origin));
  }
  // Each profile has rows of its own, so each brings them along once it sees the new address.
  followMoved({ origin, was = [] }) {
    for (const row of this.recentRows.all(0).map(read)) if (was.includes(row.origin)) this.put({ ...row, origin });
    this.sync.followMoved?.(origin, was);
  }

  async meet(server) {
    const { origin } = server, before = this.known.get(origin), made = this.made?.ids(origin);
    try {
      const answer = understood(await this.remote(server).call('hello', { made, device: this.sync.thisDevice.id }));
      if (this.find(origin)?.token !== server.token) return;
      await this.deliverUpdate(server, answer);
      if (answer.version !== syncVersion) { this.known.set(origin, { ...before, update: answer.update, me: answer.me ?? before?.me, online: false, behind: true, seen: Date.now(), problem: 'It runs a different version of dispatch. Update both.' }); return; }
      this.known.set(origin, { ...answer, behind: false, online: true, seen: Date.now(), problem: null });
      this.rememberServer(origin, answer);
      if (this.sync.problem && this.sync.sharesWith(origin)) this.sync.schedule(0);
      this.made?.learn(origin, made, answer.made);
      if (!answer.me.access.includes('run')) return this.letGo(origin, 'no longer runs chats for this computer');
      for (const row of this.rows().filter(item => item.origin === origin && item.state === 'waiting')) await this.deliver(server, row);
      await this.follow(server);
    } catch (error) {
      if (!error.status) { console.error(`${this.nameOf(origin)}:`, error); Object.assign(error, { status: 502, message: 'That device gave an unexpected reply.' }); }
      if (this.find(origin)?.token !== server.token) return;
      this.known.set(origin, { ...this.known.get(origin) ?? before, online: this.mayBeBack(before, error), problem: error.message, revoked: Boolean(error.revoked) });
      if (error.revoked) this.letGo(origin, 'removed this computer');
    }
  }

  // A device stops the chats of one it no longer allows and says nothing more about them. Left open, they could never end here.
  letGo(origin, why) {
    for (const row of this.rows().filter(item => item.origin === origin && (item.state !== 'waiting' || item.uncertain))) {
      if (row.state === 'stopping') this.remove.run(row.id);
      else this.put({ ...row, state: 'failed', uncertain: false, progress: { ...row.progress, phase: 'failed', blocked: { message: `${this.nameOf(origin)} ${why}, so this chat was stopped there.` } } });
    }
  }

  callUpdate(origin, input) { return this.remote(this.find(origin)).call('update', input); }
  // An update asked for while that device was off. It is sent as soon as it answers again.
  wantUpdate(origin, update) { this.edit(list => list.map(item => { if (item.origin !== origin) return item; const { update: _, ...rest } = item; return update ? { ...rest, update } : rest; })); }
  async deliverUpdate({ origin, update }, answer) {
    if (!update || !answer.update) return;
    this.wantUpdate(origin, null);
    await this.callUpdate(origin, { action: 'start', ...update }).catch(error => console.error('Update of a device:', error.message));
  }

  // A restart or a moment of bad network is not a device that is off, so what it offers stays in place for a while.
  mayBeBack(before, error) { return Boolean(before?.online) && error.status === 502 && Date.now() - before.seen < this.everyMs * missesAllowed; }
  // Until it was asked once, a device that worked before counts as there.
  isOnline(origin) { return this.known.get(origin)?.online ?? Boolean(this.find(origin)?.last); }

  // What was last known, so a server that is off is still named and offered after a restart here.
  rememberServer(origin, { me, update, server: { name, device, runs, account, providers, connections, staysOn }, profiles }) {
    const last = { device, access: me.access, runs, account, providers, connections, staysOn, profiles, ...(update?.managed && { version: { managed: true, build: update.build, name: update.name } }) }, saved = this.find(origin);
    if (saved && (saved.server !== name || JSON.stringify(saved.last) !== JSON.stringify(last))) this.edit(list => list.map(item => item.origin === origin ? { ...item, server: name, last } : item));
  }

  // The same id every time, so a chat whose reply was lost on the way is found again on the server, never started twice.
  async deliver(server, row) {
    this.put({ ...row, uncertain: true });
    try {
      const view = await this.remote(server).call('run', { id: row.id, profile: this.sync.identity.ensure().id, body: row.body });
      this.update(this.row(row.id), view);
    } catch (error) {
      if (!error.status) throw error;
      const current = this.row(row.id);
      if (error.unsent) { this.put({ ...current, uncertain: row.uncertain }); throw error; }
      if (error.refused) return this.put({ ...current, state: 'failed', uncertain: false, progress: { phase: 'failed', blocked: { message: error.message } } });
      throw error;
    }
  }

  // A computer that opened a profile kept there also says what it is working on itself.
  async follow(server) {
    const { origin } = server, shares = this.sync.sharesWith(origin), working = shares ? [...this.runs.own.views(), ...this.sentViews(origin)] : [], mine = this.rows().filter(row => row.origin === origin && row.state !== 'waiting').slice(0, asksAtOnce);
    if (!mine.length && !shares) return this.seeOthers(origin, []);
    const { chats, marks = {} } = await this.remote(server).call('runs', { profile: this.sync.identity.ensure().id, ids: mine.map(row => row.id), ...(shares && { working }) }), found = new Map(chats.map(view => [view.id, view]));
    this.lost(origin, mine.filter(row => !found.has(row.id)));
    for (const row of mine) {
      if (row.state === 'stopping' && !await this.stopOn(row)) continue;
      if (found.has(row.id)) this.update(this.row(row.id), found.get(row.id));
    }
    if (shares) this.marks = marks;
    const ids = new Set(mine.map(row => row.id));
    const views = chats.filter(view => !ids.has(view.id) && !over(view.phase)), before = this.others.filter(item => item.origin === origin);
    this.seeOthers(origin, views);
    if (before.some(item => !views.some(view => view.id === item.id))) this.sync.schedule(0);
  }
  // Its data may be gone or come from an older copy. Once may be chance, so it is asked a few times before the chat ends here.
  lost(origin, missing) {
    this.unknownThere = new Map([...[...this.unknownThere].filter(([, item]) => item.origin !== origin), ...missing.map(({ id }) => [id, { origin, times: (this.unknownThere.get(id)?.times ?? 0) + 1 }])]);
    for (const row of missing) if (row.state === 'sent' && this.unknownThere.get(row.id).times >= missesAllowed)
      this.put({ ...row, state: 'failed', progress: { ...row.progress, phase: 'failed', blocked: { message: `${this.nameOf(origin)} no longer has this chat. Send it again if you still need it.` } } });
  }
  // Replaced in one step, so a chat another computer sent never blinks out of view while it is being read again.
  seeOthers(origin, views) { this.others = [...this.others.filter(item => item.origin !== origin), ...views.map(view => ({ ...view, origin }))]; }

  // What this profile has running on further devices, for the others that have it open. They can only watch it.
  sentViews(except) {
    return this.rows().filter(row => row.origin !== except && row.state === 'sent' && row.progress?.run).map(({ id, origin, thread, createdAt, body, progress }) => ({
      id, title: redact(body.title), input: redact(body.input), chat: thread, from: this.sync.device.name, device: this.nameOf(origin), watch: true, createdAt, phase: 'running', project: body.project ?? null, repository: body.repository?.name ?? null, run: progress.run }));
  }

  // A server that never heard of it has nothing to stop.
  async stopOn(row) {
    try { await this.command(row, { kind: 'stop' }); return true; } catch (error) {
      if (!error.unsupported) throw error;
      this.remove.run(row.id);
      return false;
    }
  }

  update(row, view) {
    const { turns = [], ...progress } = view;
    if (!over(view.phase)) return this.put({ ...row, state: row.state === 'stopping' ? 'stopping' : 'sent', uncertain: false, progress });
    for (const turn of turns) this.sync.keepTurn(turn, { origin: row.origin, name: this.nameOf(row.origin) });
    this.put({ ...row, state: view.phase === 'done' ? 'finished' : 'failed', uncertain: false, body: view.run ? { ...row.body, files: undefined, images: undefined, shared: undefined } : row.body, progress });
  }

  calledItself(origin) { return this.known.get(origin)?.server?.name ?? this.find(origin)?.server ?? new URL(origin).host; }
  // Two devices can have the same name, and a chat must never go to the wrong one. Their addresses tell them apart.
  nameOf(origin) {
    const name = this.calledItself(origin), taken = this.list().filter(item => item.origin !== origin).map(item => this.calledItself(item.origin));
    return taken.some(other => other.toLowerCase() === name.toLowerCase()) ? `${name.slice(0, 36)} (${new URL(origin).hostname.split('.')[0].slice(0, 20)})` : name;
  }

  usable(origin) {
    const server = this.find(origin), state = this.known.get(origin);
    if (!server) throw new InputError('Choose one of your devices.', 404);
    if (state?.online && !state.me.access.includes('run')) throw new InputError(`${this.nameOf(origin)} has not allowed this computer to run chats yet.`, 409);
    return server;
  }

  // Only this one chat goes to the server: what you typed, and for a reply the first request and recent turns.
  async submit({ id = randomUUID(), origin, input, chat, kind = 'auto', projectId, workspaceId, access, afk, execution, files, images }) {
    this.usable(origin);
    if (typeof input !== 'string' || !input.trim() || input.length > 12_000) throw new InputError('Enter a request of up to 12,000 characters.');
    if (!['auto', 'answer', 'change'].includes(kind)) throw new InputError('Task kind must be change or answer.');
    if (this.row(id)) return { id, chat: this.row(id).thread ?? id };
    const shared = chat ? await this.sync.contextFor(chat) : null, title = shared?.title ?? input.trim().split('\n')[0].slice(0, 96);
    const body = { input: input.trim(), title, kind, chat: shared?.thread ?? null, ...(shared && { shared: shared.context }), repository: this.made?.repository(projectId) ?? await this.sync.repositoryFor(projectId, shared?.thread), project: this.sync.groupFor(workspaceId), access, afk, execution, files, images };
    this.insert.run(id, origin, shared?.thread ?? null, JSON.stringify(body), Date.now());
    this.schedule(0);
    return { id, chat: shared?.thread ?? id };
  }

  // It can change device only while it is certain that the server never received it.
  movable(id) {
    const row = this.row(id);
    if (row?.state === 'failed' && !row.progress?.run) return row;
    if (row?.state !== 'waiting' || row.uncertain) throw new InputError(row?.uncertain ? `It may already have reached ${this.nameOf(row.origin)}. Wait until that device answers, or cancel it.` : 'It has already started, so it cannot move.', 409);
    return row;
  }
  move(id, origin) {
    const row = this.movable(id);
    this.usable(origin);
    this.put({ ...row, origin, state: 'waiting', progress: null });
    this.schedule(0);
    return { id };
  }
  take(id) {
    const row = this.movable(id);
    this.remove.run(id);
    return row;
  }
  restore(row) {
    this.insert.run(row.id, row.origin, row.thread, JSON.stringify(row.body), row.createdAt);
  }

  // Before the server has it, cancelling is enough. Afterwards the server has to stop it, as soon as it can be reached.
  async cancel(id) {
    const row = this.row(id);
    if (!row || row.state === 'finished') throw new InputError('This chat is already over.', 409);
    if (row.state === 'failed' || row.state === 'waiting' && !row.uncertain) { this.remove.run(id); return { cancelled: true }; }
    this.put({ ...row, state: 'stopping' });
    this.schedule(0);
    return { cancelled: false };
  }

  async command(row, input) {
    const view = await this.commandOnce(this.usable(row.origin), { ...input, id: row.id, profile: this.sync.identity.ensure().id, key: randomUUID() });
    if (this.row(row.id)) this.update(this.row(row.id), view);
    return view;
  }
  // The key lets that device recognise a command whose answer got lost, so it can be sent again without happening twice.
  async commandOnce(server, command) {
    const remote = this.remote(server);
    return this.askTwice(() => remote.call('command', command), this.known.get(server.origin)?.server?.once);
  }
  async askTwice(ask, knowsKeys) {
    try { return await ask(); } catch (error) {
      if (!error.unsent && !(error.unclear && knowsKeys)) throw error;
      await sleep(againMs);
      return ask();
    }
  }
  // A change to any chat on a device this one may manage, in whichever profile it is.
  async steer(origin, id, input) {
    return this.#change(origin, `/api/conversations/${id}`, input);
  }
  settle(origin, input) { return this.#change(origin, '/api/needs', input); }
  async #change(origin, path, input) {
    const remote = this.remote(this.find(origin));
    try { return await this.askTwice(() => remote.post(path, input, AbortSignal.timeout(steerMs)), true); } catch (error) {
      if (error.unsupported) throw new InputError(`Update dispatch on ${this.nameOf(origin)} to change its chats from here.`, 409);
      throw error;
    } finally { this.schedule(0); }
  }
  // Any chat of this profile on a server can be answered or stopped, including one another computer sent.
  act(id, input) {
    const row = this.row(id) ?? this.others.find(item => item.id === id);
    if (!row) throw new InputError('This chat is no longer running on another device.', 409);
    if (row.watch) throw new InputError(`This chat is working on ${row.device}. Steer it there.`, 409);
    return this.command(row, input).finally(() => this.schedule(0));
  }

  // The device that has the files of a run which is not on this one.
  holderOf(run) {
    const open = [...this.others.filter(item => !item.watch), ...this.rows().map(row => ({ origin: row.origin, run: row.progress?.run }))].find(item => item.run?.id === run);
    if (open) return open.origin;
    return this.find(this.sync.originOf(this.sync.records.get('turn', run)?.device))?.origin ?? null;
  }
  file({ origin, ...input }) { return this.remote(this.usable(origin)).call('file', { ...input, profile: this.sync.identity.ensure().id }); }

  // What a chat changed on the device it ran on. It is read each time and never kept here.
  async diff({ origin, run }) {
    const server = this.usable(origin);
    try { return await this.remote(server).call('diff', { run, profile: this.sync.identity.ensure().id }); } catch (error) {
      if (error.unsupported) throw new InputError(`Update dispatch on ${this.nameOf(origin)} to see its changes here.`, 409);
      throw error;
    }
  }

  chats() {
    const own = this.recentRows.all(Date.now() - 7 * 86_400_000).map(read).map(row => ({ id: row.id, origin: row.origin, device: this.nameOf(row.origin), online: this.isOnline(row.origin), state: row.state, uncertain: row.uncertain,
      chat: row.thread, title: row.body.title, input: row.body.input, createdAt: row.createdAt, progress: row.progress, repository: row.body.repository?.name ?? null, project: row.body.project, mine: true }));
    const elsewhere = [...this.others, ...this.runs.visitors.list()].map(({ origin = null, chat, title, input, createdAt, from, device, watch = false, project = null, repository = null, ...progress }) => ({ id: progress.id, origin, device: device ?? this.nameOf(origin), online: !origin || this.isOnline(origin), state: 'sent', uncertain: false,
      chat, title, input, createdAt, from, project, repository, progress, mine: false, watch }));
    return [...own, ...elsewhere];
  }

  overview() {
    const here = appProfiles(this.engine.dataDir), list = this.list();
    // Another profile of this computer may have connected one.
    if (this.started && list.some(({ origin }) => !this.rounds.get(origin))) this.schedule();
    return list.map(({ origin, was = [], last, update: wanted }) => {
      const { online = this.isOnline(origin), seen = null, problem = null, revoked = false, me, server = {}, asks = [], calls = [], update = last?.version ?? null, behind = false, profiles = last?.profiles ?? [] } = this.known.get(origin) ?? {};
      const opened = new Set(here.filter(profile => profile.keptOn === origin || was.includes(profile.keptOn)).map(profile => profile.remote));
      return { origin, online, seen: online ? null : seen, problem, revoked, access: [], runs: 'off', ...last, ...(me && { access: me.access }), asks, calls: online ? calls : [], update, behind, updateLater: Boolean(wanted), ...server, name: this.nameOf(origin), profiles: profiles.map(profile => ({ ...profile, open: opened.has(profile.id) })) };
    });
  }
}
