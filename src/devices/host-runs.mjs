import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { terminal } from '../catalog.mjs';
import { intent } from '../director-control.mjs';
import { InputError } from '../engine.mjs';
import { Once } from '../once.mjs';
import { shareable, turnBody } from '../sync/collect.mjs';
import { providerName } from '../providers.mjs';
import { widgetRequest } from '../widget-layout.mjs';
import { addWithoutCommands } from './local-copies.mjs';
import { boardEntries, isLanding } from '../board-state.mjs';
import { isFresh, needsYou } from '../chat-projects.mjs';
import { OwnChats, Visitors } from './own-chats.mjs';
import { cloneRepository, validPlace } from './repositories.mjs';
import { runView } from './run-view.mjs';

const idShape = /^[a-f0-9-]{36}$/, bodyLimit = 7_500_000, filePart = 4_000_000;
const read = row => row && { ...row, body: JSON.parse(row.body), blocked: row.blocked ? JSON.parse(row.blocked) : null };
const interrupted = 'That device restarted before this chat began, so it was not started again. Send it again.';
const cloneFailed = 'That device could not clone the repository.';

const validShared = shared => shared === undefined || idShape.test(shared?.chatId ?? '') && idShape.test(shared.previous ?? '') && typeof shared.title === 'string' && Array.isArray(shared.context);
function validBody(body) {
  return validShared(body?.shared) && typeof body?.input === 'string' && body.input.trim() && body.input.length <= 12_000 && typeof body.title === 'string' && JSON.stringify(body).length <= bodyLimit;
}

const requestFields = ({ input, title, kind, chat, shared, repository, project, access, afk, execution, files, images }) => ({ input, title, kind, chat, shared, repository, project, access, afk, execution, files, images });

// Runs chats other devices send to this one, once that is allowed. A chat's id becomes the run's id and is
// written down before anything starts, so a retry, a repeated delivery or a crash can never start the same work twice.
export class HostRuns {
  working = new Set();
  visitors = new Visitors();
  commands = new Once();
  constructor({ live, thisDevice, sync, clone = cloneRepository }) {
    Object.assign(this, { live, thisDevice, sync, clone, remotes: sync.remotes, engine: live.engine, own: new OwnChats({ live, sync, carriedOnHere: run => this.carriedOnHere(run) }) });
    const { db } = this.engine.store;
    db.exec(`CREATE TABLE IF NOT EXISTS host_runs (id TEXT PRIMARY KEY, device TEXT NOT NULL, deviceName TEXT NOT NULL, profile TEXT NOT NULL, state TEXT NOT NULL,
      body TEXT NOT NULL, blocked TEXT, createdAt INTEGER NOT NULL)`);
    this.one = db.prepare('SELECT * FROM host_runs WHERE id=?');
    this.open = db.prepare("SELECT * FROM host_runs WHERE state NOT IN ('finished','failed') ORDER BY createdAt");
    this.insert = db.prepare("INSERT OR IGNORE INTO host_runs VALUES (?,?,?,?,'received',?,NULL,?)");
    this.write = db.prepare('UPDATE host_runs SET state=?, blocked=? WHERE id=?');
    this.writeBody = db.prepare('UPDATE host_runs SET body=? WHERE id=?');
  }

  get limit() { return this.thisDevice.runs; }
  row(id) { return read(this.one.get(id)); }
  // Newest first. A chat that carried on by itself has more than one run.
  runs(id) { return this.engine.runs.filter(run => run.remote?.id === id); }
  run(id) { return this.runs(id)[0] ?? null; }
  // A reply typed on this device after the sent chat was over. The sender no longer asks about it, so it counts as this device's own.
  carriedOnHere({ id, remote }) {
    const row = this.row(remote.id);
    return id !== remote.id && ['finished', 'failed'].includes(row?.state) && row.body.stored === true;
  }
  set(id, state, blocked = null) { this.write.run(state, blocked && JSON.stringify(blocked), id); }
  fail(id, message) {
    this.set(id, 'failed', { message });
    this.forgetInput(id);
  }
  // The words of a request are kept only until it is over; the turn it became has its own, cleaned copy.
  forgetInput(id) {
    const { title, chat = null, stored } = this.row(id).body;
    this.writeBody.run(JSON.stringify({ title, chat, stored, input: '' }), id);
  }

  accept(device, { id, profile, body }) {
    const known = this.row(id);
    if (known && known.device !== device.id) throw new InputError('Unsupported request.', 409);
    if (known) return this.view(known);
    if (this.limit === 'off') throw new InputError('This device does not run chats for others. Turn that on in its settings, under Devices.', 409);
    if (!idShape.test(id ?? '') || !idShape.test(profile ?? '') || !validBody(body)) throw new InputError('Unsupported request. Update dispatch on both sides.');
    this.insert.run(id, device.id, device.name, profile, JSON.stringify({ ...requestFields(body), stored: this.stores(device, profile) }), Date.now());
    this.begin(id);
    return this.view(this.row(id));
  }

  begin(id) {
    this.set(id, 'starting');
    this.working.add(id);
    return this.start(this.row(id)).then(() => this.started(id), error => this.notStarted(id, error)).finally(() => this.working.delete(id));
  }

  started(id) {
    const { state, blocked } = this.row(id);
    this.engine.store.save();
    if (state === 'failed') this.stop(id, blocked.message);
    else this.set(id, 'started');
  }

  // Something to settle first, such as a missing repository, goes back to the computer that asked.
  notStarted(id, error) {
    const { question, blocked } = error;
    if (this.run(id)) return this.started(id);
    if (this.row(id).state === 'failed') return;
    if (blocked) return this.set(id, 'blocked', blocked);
    if (question?.candidates?.length) return this.set(id, 'blocked', { reason: 'choose', message: error.message, options: question.candidates.map(({ id: value, name }) => ({ value, label: name })) });
    if (!error.status) console.error('Chat from another computer:', error);
    this.fail(id, error.status ? error.message : 'That device could not start this chat. Check its log.');
  }

  async start({ id, device, deviceName, profile, body }) {
    const { limit } = this;
    if (limit === 'off') throw new InputError('This device stopped running chats for others.', 409);
    const remote = { id, profile, requester: { id: device, name: deviceName }, access: limit, stored: body.stored === true, project: body.project ?? null };
    if (await this.resume(body, remote)) return;
    const automatic = body.kind === 'auto', action = automatic ? intent(body.input) : body.kind;
    const answer = action !== 'change' || automatic && widgetRequest(body.input, this.live.savedProjects().map(project => project.name));
    const input = { input: body.input, projectId: await this.projectFor(body), kind: answer ? 'answer' : 'change', execution: this.execution(body.execution), ...(body.access && !answer && { access: body.access }), afk: body.afk, files: body.files, images: body.images };
    const options = { director: true, conversational: automatic || Boolean(body.shared), ownerAccess: body.kind !== 'answer', remote, ...(body.shared && { shared: body.shared }) };
    await this.live.create(input, options).catch(error => {
      // Nobody is here to choose how it is delivered, so the change stays on the server until someone asks for more.
      if (error.question?.kind !== 'delivery') throw error;
      return this.live.create({ ...input, localOnly: true }, options);
    });
  }

  // The same provider session, when the last reply ran here. Otherwise a new one that knows what was said.
  async resume({ shared, input, afk, execution, files, images }, remote) {
    const last = shared && this.engine.runs.find(run => run.id === shared.previous);
    if (!last?.sessionId || !this.continues(last, remote) || last.supersededBy || !terminal.has(last.status) || !existsSync(last.workspace)) return false;
    try {
      const model = this.execution(execution);
      if (model !== 'auto') this.live.switchModel(last.id, model);
      if (afk !== undefined) last.afk = afk;
      await this.live.followup(last.id, { input, files, images }, { remote });
      return true;
    } catch (error) {
      if (error.status && !error.refused && !this.run(remote.id)) return false;
      throw error;
    }
  }

  // Only a chat of the same profile carries on in its own session.
  continues(last, { profile, stored }) { return last.remote ? last.remote.profile === profile : stored; }

  execution(value) {
    if (!value?.provider) return 'auto';
    const known = this.live.modelCatalog?.models?.some(item => item.provider === value.provider && (value.model == null || item.model === value.model));
    // Another agent would mean another account, so a choice that is not available here is refused, never replaced.
    if (!known) throw Object.assign(new InputError(`${providerName(value.provider)} with ${value.model ?? 'its default model'} is not available on ${this.thisDevice.name}. Choose another model and send it again.`, 409), { refused: true });
    return { provider: value.provider, model: value.model, ...(value.effort && { effort: value.effort }) };
  }

  async projectFor({ projectId, repository }) {
    if (projectId) return projectId;
    if (!repository) return 'auto';
    const found = this.live.projects.find(({ id }) => id === repository.project) ?? await this.sync.projectOf(repository.remote);
    if (found) return found.id;
    throw Object.assign(new InputError(`${repository.name} is not on this device.`, 409), { blocked: { reason: 'repository', name: repository.name, clone: validPlace(repository.place) } });
  }

  // A device sends a command again when the answer got lost. The same key gives the same answer and does nothing twice.
  command(device, { key, ...command }) {
    if (!idShape.test(key ?? '')) return this.perform(device, command);
    return this.commands.do(`${device.id} ${key}`, () => this.perform(device, command));
  }
  async perform(device, { id, profile, kind, ...input }) {
    const row = this.row(id), own = !row && this.stores(device, profile) ? this.own.find(id) : null;
    if (own) return this.own.command(own, kind, input);
    if (!row || !this.visible(device, row, profile)) throw new InputError('This chat is not on that device.', 404);
    const actions = { stop: () => this.stop(id, 'Stopped from another device.'), answer: () => this.live.interactions.answer(this.run(id)?.id, input), message: () => this.redirect(id, input), clone: () => this.cloneFor(row), choose: () => this.choose(row, input.value) };
    if (!Object.hasOwn(actions, kind)) throw new InputError('Unsupported command.');
    await actions[kind]();
    return this.view(this.row(id));
  }

  // Ends this turn and carries on with the new words. In between the chat is not over.
  async redirect(id, { input }) {
    this.working.add(id);
    try { await this.live.interrupt(this.run(id)?.id, { input }); this.engine.store.save(); } finally { this.working.delete(id); }
  }

  stop(id, message) {
    const run = this.run(id);
    if (run && !terminal.has(run.status)) this.engine.cancel(run.id, message);
    else if (!run) this.fail(id, message);
  }
  choose({ id, state, body, blocked }, value) {
    if (state !== 'blocked' || !blocked.options?.some(option => option.value === value)) throw new InputError('Choose one of the repositories listed.');
    this.writeBody.run(JSON.stringify({ ...body, projectId: value }), id);
    this.begin(id);
  }

  // Only after the owner chose it, from an address both sides checked, with the Git sign-in this server already has.
  cloneFor({ id, state, body, blocked }) {
    if (state !== 'blocked' || blocked.reason !== 'repository' || !blocked.clone) throw new InputError('There is nothing to clone.', 409);
    this.set(id, 'cloning', blocked);
    this.working.add(id);
    this.cloned(id, body).catch(error => { if (this.row(id).state === 'cloning') this.set(id, 'blocked', { ...blocked, problem: error.status ? error.message : cloneFailed }); }).finally(() => this.working.delete(id));
  }
  async cloned(id, body) {
    const { place, name } = body.repository, folder = await this.clone(place);
    const project = await addWithoutCommands(this.live, { folder, name });
    this.writeBody.run(JSON.stringify({ ...body, projectId: project.id }), id);
    if (this.row(id).state === 'cloning') await this.begin(id);
  }

  // Called on every tick, so a restart, a withdrawn permission and a finished run are all settled in one place.
  settle() {
    for (const row of this.open.all().map(read)) {
      const run = this.run(row.id);
      if (this.limit === 'off') this.stop(row.id, 'This device stopped running chats for others.');
      else if (!this.working.has(row.id)) this.recover(row, run);
      if (run && terminal.has(run.status) && !this.working.has(row.id) && this.row(row.id).state === 'started') { this.set(row.id, 'finished'); this.forgetInput(row.id); }
    }
  }
  recover({ id, state, blocked }, run) {
    if (state === 'received') this.begin(id);
    if (state === 'starting') { if (run) this.set(id, 'started'); else this.fail(id, interrupted); }
    if (state === 'cloning') this.set(id, 'blocked', { ...blocked, problem: 'That device restarted while it was cloning.' });
  }

  forgetDevice(device) { this.visitors.forget(device); for (const row of this.open.all()) if (row.device === device) this.stop(row.id, 'The device that asked for this was removed.'); }

  stores(device, profile) { return device.access.includes('profile') && this.sync.identity.current?.id === profile; }

  // A chat belongs to the computer and profile that sent it. In the profile stored here, its other computers see it too.
  visible(device, row, profile) {
    return row.profile === profile && (row.device === device.id || this.stores(device, profile) && row.body.stored === true);
  }

  // What is behind a chat, read when someone looks and kept by nobody. Whoever may run chats here can already read it.
  behind(device, id, profile) {
    const run = this.engine.runs.find(item => item.id === id), row = run?.remote && this.row(run.remote.id);
    if (!run || !(run.remote ? row && this.visible(device, row, profile) : this.stores(device, profile))) throw new InputError('This chat is not on that device.', 409);
    return run;
  }
  async diff(device, { run: id, profile }) {
    const run = this.behind(device, id, profile);
    if (!run.baseSha) throw new InputError('This chat has not changed any files.', 409);
    try { return await this.live.diff(id); } catch (error) {
      if (!error.status) throw error;
      throw new InputError(`${this.thisDevice.name} no longer has the files this chat changed.`, 409);
    }
  }
  file(device, { run: id, profile, artifact, from = 0 }) {
    const run = this.behind(device, id, profile), found = this.live.browserEvidence.artifact({ ...run, artifacts: run.artifacts ?? [] }, String(artifact));
    if (!found || !Number.isSafeInteger(from) || from < 0) throw new InputError(`${this.thisDevice.name} no longer has this file.`, 409);
    const { path, name, extension, mimeType, source, panel } = found, handle = openSync(path, 'r');
    try {
      const { size } = fstatSync(handle), bytes = Buffer.alloc(Math.max(0, Math.min(filePart, size - from)));
      readSync(handle, bytes, 0, bytes.length, from);
      return { name, extension, mimeType, source, size, ...(panel && { panel }), data: bytes.toString('base64') };
    } finally { closeSync(handle); }
  }

  // Every chat of the profile kept here: sent by a computer, started on this device, or working on another computer.
  async list(device, { profile, ids = [], working }) {
    this.settle();
    const wanted = Array.isArray(ids) ? ids.slice(0, 200).map(id => this.row(id)).filter(Boolean) : [], open = this.open.all().map(read), stores = this.stores(device, profile);
    const rows = new Map([...wanted, ...open].filter(row => this.visible(device, row, profile)).map(row => [row.id, row]));
    if (stores) this.visitors.put(device, working);
    return [...await Promise.all([...rows.values()].map(row => this.view(row))), ...(stores ? [...this.own.views(), ...this.sync.servers.sentViews(), ...this.visitors.list(device.id)] : [])];
  }

  // Which of this profile's chats need someone or have a reply nobody read, by their latest turn, as the list here shows them.
  marks(device, profile) {
    if (!this.stores(device, profile)) return {};
    const { board } = this.engine.store.state, entries = boardEntries({ runs: this.sync.summaries(), board }).filter(entry => entry.latest && !isLanding(entry));
    return Object.fromEntries(entries.map(entry => [entry.latest.id, needsYou(entry) ? 'needs' : isFresh(entry, board?.seenFrom) ? 'fresh' : null]).filter(([, mark]) => mark).slice(-500));
  }

  async view(row) {
    const { id, state, blocked, body, deviceName, createdAt } = row, run = this.run(id), over = Boolean(run && terminal.has(run.status) && !this.working.has(id));
    return {
      id, title: body.title, input: body.input, chat: body.chat ?? null, from: deviceName, createdAt, phase: this.phase(state, run, over), ...(blocked && { blocked }), ...(run && { run: runView(run) }),
      ...(over && { turns: await this.turns(id) }),
    };
  }
  turns(id) {
    return Promise.all(this.runs(id).filter(shareable).map(async run => ({ id: run.id, body: await turnBody(run, { runs: this.engine.runs, projects: this.live.projects, project: run.remote.project, remotes: this.remotes }) })));
  }
  phase(state, run, over) {
    if (['failed', 'blocked', 'cloning'].includes(state)) return state;
    if (over) return 'done';
    return run ? 'running' : 'starting';
  }
}
