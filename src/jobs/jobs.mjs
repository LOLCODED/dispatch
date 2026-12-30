import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { conversationKey } from '../board-state.mjs';
import { rootOf } from '../conversations.mjs';
import { InputError } from '../engine.mjs';
import { redact } from '../redact.mjs';
import { pictureTypes } from './items.mjs';
import { jobPage } from './page.mjs';
import { lastLine, latestItems, minutesLeft, progressIn, readable } from './progress.mjs';
import { isGone, lookElsewhere, lookMs } from './elsewhere.mjs';
import { JobRunner } from './runner.mjs';
import { newestPicture } from './picture.mjs';
import { isOpen, limits } from './tool.mjs';
import { SharedWindows } from './windows.mjs';

const everyMs = 1500, dayMs = 86_400_000, tailBytes = 8000;
const wrong = new Set(['failed', 'lost', 'skipped']);
const problems = { lost: 'It ended without a result. This computer may have restarted.' };
const words = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';

function folderOf(run, cwd) {
  const base = run.workspace ?? homedir(), path = cwd ? isAbsolute(cwd) ? cwd : resolve(base, cwd) : base;
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new InputError(`There is no folder ${path}.`);
  return path;
}

// Only this computer's own addresses, because the view opens them without asking.
function addressOf(value) {
  if (value === undefined) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.hostname === '0.0.0.0') url.hostname = 'localhost';
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || !/^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(url.hostname)) throw new InputError('Give the address the app has on this computer, like http://localhost:5173.');
  return url.href;
}

function pageOf(html) {
  if (typeof html !== 'string' || !html.trim() || html.length > limits.html) throw new InputError(`Give the page as html of up to ${limits.html} characters.`);
  return html;
}

// Commands that go on by themselves. They are kept in the workspace state, so closing dispatch loses sight of none.
export class Jobs {
  constructor(live, { runner = new JobRunner(join(live.engine.dataDir, 'jobs')) } = {}) { this.live = live; this.runner = runner; this.ready = false; this.looks = new Map(); this.windows = new SharedWindows(this); }

  get items() { return this.live.engine.store.state.jobs ??= []; }
  connect() { this.ready = true; this.#watch(); }
  close() { this.ready = false; clearTimeout(this.timer); }
  get running() { return this.items.filter(job => isOpen(job)); }

  async call(run, args, { signal } = {}) {
    if (!this.ready) throw new InputError('Background jobs need the dispatch app.');
    if (args.action === 'start') return this.#ask(run, args, signal);
    if (args.action === 'watch') return this.#follow(run, args);
    if (args.action === 'window') return this.windows.ask(run, { name: words(args.name, limits.name) || 'a window', signal });
    if (args.action === 'list') return { jobs: this.items.filter(job => isOpen(job) || job.chat === this.#chatOf(run)).slice(-50).map(job => this.#told(job)) };
    const job = this.#find(args.id);
    if (args.action === 'page') { if (job.chat !== this.#chatOf(run)) throw new InputError('That job belongs to another chat.'); this.#setPage(job, pageOf(args.page)); this.#save(); return { ...this.#told(job), note: 'The operator sees this page now.' }; }
    if (args.action === 'stop') { if (job.chat !== this.#chatOf(run)) throw new InputError('That job belongs to another chat. Only the operator can stop it.'); await this.#stop(job); return this.#told(job); }
    const told = { ...this.#told(job), log: this.log(job.id, limits.log) };
    return job.screen && job.state === 'running' ? this.#seen(run, job, told) : told;
  }

  async #seen(run, job, told) {
    if (job.chat !== this.#chatOf(run)) throw new InputError('That screen belongs to another chat.');
    const picture = await newestPicture(this.runner.screen(job.id).picture);
    if (!picture) return { ...told, note: 'There is no picture yet.' };
    return { content: [{ type: 'image', data: picture.bytes.toString('base64'), mimeType: picture.type }, { type: 'text', text: JSON.stringify(told) }] };
  }

  showWindow(run, name) {
    if (!this.ready) throw new InputError('Showing a window needs the dispatch app.');
    if (this.running.length >= limits.open) throw new InputError(`${limits.open} jobs are already open. Wait for some to end.`, 409);
    const at = new Date().toISOString(), job = { id: randomUUID(), chat: this.#chatOf(run), runId: run.id, name: words(name, limits.name) || 'A window', command: '', screen: 'window', at, state: 'running', startedAt: at };
    this.runner.makeFolder(job.id);
    this.live.engine.store.state.jobs = [...this.items, job];
    this.#prune(); this.#save(); this.#watch();
    return job;
  }
  windowPicture(id) {
    const job = this.#find(id);
    if (job.screen !== 'window' || job.state !== 'running') throw new InputError('This window is no longer shown.', 409);
    return this.runner.screen(id).picture;
  }
  async keepPicture(path, bytes) { await writeFile(`${path}.part`, bytes, { mode: 0o600 }); await rename(`${path}.part`, path); }

  // A job runs outside any sandbox, so a chat that asks first asks for this too.
  async #ask(run, args, signal) {
    const name = words(args.name, limits.name), group = words(args.group, limits.group), url = addressOf(args.url), page = args.page === undefined ? null : pageOf(args.page), screen = ['look', 'use'].includes(args.screen) ? args.screen : null, command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!name) throw new InputError('Name the job in a few plain words.');
    if (!command || command.length > limits.command) throw new InputError('Give one command of up to 8,000 characters.');
    if (this.running.length >= limits.open) throw new InputError(`${limits.open} jobs are already open. Wait for some to end.`, 409);
    const after = args.after ? this.#find(args.after).id : null, cwd = folderOf(run, args.cwd);
    if (this.live.runAccess(run) !== 'full') {
      const answer = await this.live.sensitiveWrites.call(run, { tool_name: 'Bash', input: { command, description: `${name}. It keeps running in the background.` } }, { signal });
      if (answer.behavior !== 'allow') throw new InputError(answer.message);
    }
    const job = { id: randomUUID(), chat: this.#chatOf(run), runId: run.id, name, command, cwd, ...(url && { url }), ...(screen && { screen }), ...(group && { group }), ...(after && { after }), at: new Date().toISOString(), state: 'waiting' };
    if (page) this.#setPage(job, page);
    this.live.engine.store.state.jobs = [...this.items, job];
    this.#prune();
    await this.tick();
    if (job.state === 'failed') throw new InputError(`It could not start: ${job.problem}`);
    return this.#told(job);
  }

  // Looks at work that goes on in another chat. It reads and runs nothing, so nobody has to allow it.
  async #follow(run, args) {
    if (this.running.length >= limits.open) throw new InputError(`${limits.open} jobs are already open. Wait for some to end.`, 409);
    const { ref, device, away, name, state, ...now } = await lookElsewhere(this.live.chatReader, args), chat = this.#chatOf(run);
    if (state !== 'running') throw new InputError(`That has already ended: ${state}${now.problem ? ` (${now.problem})` : ''}. Go on now.`, 409);
    const known = this.running.find(job => job.chat === chat && job.watch?.ref === ref && job.watch.job === args.job);
    if (known) return this.#told(known);
    const at = new Date().toISOString(), job = { id: randomUUID(), chat, runId: run.id, name: words(args.name, limits.name) || words(name, limits.name), command: '', watch: { ref, device, away, ...(args.job && { job: args.job }) }, at, state: 'running', startedAt: now.startedAt ?? at, ...(now.progress && { progress: now.progress }) };
    this.live.engine.store.state.jobs = [...this.items, job];
    this.#prune(); this.#save(); this.#watch();
    return this.#told(job);
  }
  #lookAt(job) {
    if (Date.now() - (this.looks.get(job.id) ?? 0) < lookMs) return;
    this.looks.set(job.id, Infinity);
    lookElsewhere(this.live.chatReader, job.watch, job.at).then(found => this.#seenThere(job, found), error => this.#notSeen(job, error)).finally(() => this.looks.set(job.id, Date.now()));
  }
  #seenThere(job, { state, progress, startedAt, problem }) {
    if (!isOpen(job)) return;
    Object.assign(job, { progress: progress ?? job.progress, startedAt: startedAt ?? job.startedAt, problem: undefined });
    if (state === 'running') this.#save(); else this.#end(job, state, problem);
  }
  // A device that sleeps says nothing about its work, so this goes on until it answers.
  #notSeen(job, error) {
    if (!isOpen(job)) return;
    if (isGone(error)) return this.#end(job, 'lost', `${job.watch.device} no longer has it.`);
    job.problem = `${job.watch.device} does not answer now. Its last word is shown.`;
    this.#save();
  }

  #setPage(job, html) { this.runner.savePage(job.id, html); job.page = Date.now(); }
  page(id) {
    const job = this.#find(id), html = this.runner.page(job.id);
    if (!html) throw new InputError('This job has no page of its own.', 404);
    return jobPage({ name: job.name, html });
  }
  // Only a picture the job named itself.
  async picture(id, path) {
    const job = this.#find(id), named = this.#items(job).some(item => item.picture === path), file = named && resolve(job.cwd, path);
    const found = file && await stat(file).catch(() => null);
    if (!found || !found.isFile() || found.size > limits.picture) throw new InputError('This picture is not there.', 404);
    return { bytes: await readFile(file), type: pictureTypes[extname(file).slice(1).toLowerCase()] };
  }
  #items(job) { return latestItems(this.runner.tail(job.id, limits.shownLog * 4), limits.items); }

  async act(id, action) {
    const job = this.#find(id);
    if (action === 'stop') await this.#stop(job);
    else if (action === 'retry') await this.#retry(job);
    else if (action === 'seen') { if (isOpen(job)) throw new InputError('This job is still going.', 409); job.seen = true; }
    else throw new InputError('Choose stop, retry or seen.');
    this.#save();
    return { ok: true };
  }
  async #stop(job) {
    if (!isOpen(job)) throw new InputError('This job is already over.', 409);
    const before = job.state;
    this.#end(job, 'stopped');
    if (before === 'running' && !job.watch && job.screen !== 'window') await this.runner.stop(job);
    this.#watch();
  }
  // What waited for it waits again.
  async #retry(job) {
    if (job.screen === 'window') throw new InputError('Choose the window again to show it.', 409);
    if (!wrong.has(job.state) && job.state !== 'stopped') throw new InputError('This job did not fail.', 409);
    const again = [job];
    for (const one of again) again.push(...this.items.filter(item => item.after === one.id && item.state === 'skipped'));
    for (const one of again) { for (const key of ['exitCode', 'problem', 'progress', 'items', 'finishedAt', 'startedAt', 'pid', 'pidStarted', 'seen']) delete one[key]; one.state = 'waiting'; }
    await this.tick();
  }

  tick() { return this.ticking ??= this.#round().finally(() => { this.ticking = null; this.#watch(); }); }
  async #round() {
    for (const job of this.items.filter(item => item.state === 'running')) this.#check(job);
    for (let changed = true; changed;) {
      changed = false;
      for (const job of this.items.filter(item => item.state === 'waiting')) changed = await this.#begin(job) || changed;
    }
  }
  #watch() {
    clearTimeout(this.timer);
    if (!this.ready || !this.running.length) return;
    this.timer = setTimeout(() => this.tick().catch(error => console.error('Background jobs:', error.message)), everyMs);
    this.timer.unref();
  }

  async #begin(job) {
    const first = job.after && this.items.find(item => item.id === job.after);
    if (first && isOpen(first)) return false;
    if (first && first.state !== 'done') { this.#end(job, 'skipped', `“${first.name}” did not finish.`); return true; }
    Object.assign(job, { state: 'running', startedAt: new Date().toISOString() });
    if (job.watch) { this.looks.delete(job.id); this.#save(); return true; }
    try { Object.assign(job, await this.runner.start(job)); } catch (error) { this.#end(job, 'failed', error.message); }
    if (job.state === 'stopped') await this.runner.stop(job);
    this.#save();
    return true;
  }
  #check(job) {
    if (job.watch) return this.#lookAt(job);
    if (job.screen === 'window') { if (this.windows.isQuiet(job.id)) this.#end(job, 'stopped'); return; }
    const seen = this.runner.look(job), text = this.runner.tail(job.id, tailBytes), progress = progressIn(text), items = latestItems(text, limits.stripItems);
    if (items.length && JSON.stringify(items) !== JSON.stringify(job.items)) { job.items = items; this.#save(); }
    if (JSON.stringify(progress) !== JSON.stringify(job.progress ?? null)) { job.progress = progress; this.#save(); }
    if (seen.state === 'running') { if (seen.pid && !job.pid) { Object.assign(job, { pid: seen.pid, pidStarted: seen.pidStarted }); this.#save(); } return; }
    if (seen.state === 'lost') return this.#end(job, 'lost', problems.lost);
    job.exitCode = seen.exitCode;
    this.#end(job, seen.exitCode === 0 ? 'done' : 'failed', seen.exitCode === 0 ? null : redact(lastLine(text)) || 'It said nothing about why.');
  }
  #end(job, state, problem) { Object.assign(job, { state, finishedAt: new Date().toISOString(), ...(problem && { problem: String(problem).slice(0, 300) }) }); this.#save(); this.live.parked?.tick().catch(error => console.error('Parked chats:', error.message)); }
  // Stopped by hand, or never started because the job before it was.
  wasStopped(job) { return job.state === 'stopped' || job.state === 'skipped' && this.items.some(first => first.id === job.after && this.wasStopped(first)); }

  log(id, characters = limits.shownLog) { return redact(readable(this.runner.tail(this.#find(id).id, characters * 2))).slice(-characters); }
  detail(id) { const job = this.#find(id); return { ...this.#view(job), command: redact(job.command), cwd: job.cwd, log: this.log(id), items: this.#items(job) }; }
  // Without the command or the log, which only someone who opens a job needs.
  list() { return this.items.map(job => this.#view(job)); }
  // For someone who asks how a chat is going: its open jobs and the newest that ended.
  of(chat) {
    const all = this.items.filter(job => job.chat === chat), told = [...all.filter(job => isOpen(job)), ...all.filter(job => !isOpen(job)).slice(-5)].slice(0, 30);
    return told.map(job => ({ ...this.#told(job), ...(job.state === 'running' && { lastLines: this.log(job.id, 400) }) }));
  }
  // For the screens of other devices, which cannot look a chat up here.
  recent(now = Date.now()) {
    const runs = new Map(this.live.engine.runs.map(run => [run.id, run]));
    return this.list().filter(job => isOpen(job) || wrong.has(job.state) && !job.seen || now - Date.parse(job.finishedAt) < dayMs).slice(-100).map(job => ({ ...job, chatTitle: this.live.engine.store.state.board?.items?.[job.chat]?.title ?? runs.get(job.runId)?.title?.slice(0, 120) }));
  }
  app(id) {
    const job = this.#find(id);
    if (!job.url && !job.screen) throw new InputError('This job does not serve an app.', 404);
    if (job.state !== 'running') throw new InputError('This app is not running.', 409);
    return job;
  }
  #view({ id, chat, runId, name, watch, url, screen, page, items, group, after, at, state, startedAt, finishedAt, progress, problem, seen }) {
    return { id, chat, runId, name, ...(watch && { watches: watch.device, away: watch.away }), ...(url && { url }), ...(screen && { screen }), ...(page && { page }), ...(items && { items }), group, after, at, state, startedAt, finishedAt, progress: progress ?? undefined, problem, seen, minutesLeft: state === 'running' ? minutesLeft({ progress, startedAt }) ?? undefined : undefined };
  }
  #told(job) { const { chat, runId, seen, at, page, items, ...rest } = this.#view(job); return { ...rest, exitCode: job.exitCode }; }
  #find(id) {
    const job = this.items.find(item => item.id === id);
    if (!job) throw new InputError('There is no such job. Use list to see them.', 404);
    return job;
  }
  #prune() {
    const over = this.items.filter(job => !isOpen(job) && !this.items.some(other => other.after === job.id && isOpen(other))), extra = over.slice(0, Math.max(0, this.items.length - limits.kept));
    for (const job of extra) { this.runner.forget(job.id); this.windows.forget(job.id); }
    if (extra.length) this.live.engine.store.state.jobs = this.items.filter(job => !extra.includes(job));
  }
  #chatOf(run) { return conversationKey(rootOf(run, new Map(this.live.engine.runs.map(item => [item.id, item])))); }
  #save() { this.live.engine.store.save(); }
}
