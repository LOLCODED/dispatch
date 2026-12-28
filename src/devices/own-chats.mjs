import { terminal } from '../catalog.mjs';
import { rootOf } from '../conversations.mjs';
import { InputError } from '../engine.mjs';
import { deviceName } from './grants.mjs';
import { redact } from '../redact.mjs';
import { shareable } from '../sync/collect.mjs';
import { runView } from './run-view.mjs';

const settlingMs = 60_000, visitMs = 20_000, limit = 50, idShape = /^[a-f0-9-]{36}$/;

// Chats started on this device itself, as the others that open its profile see and steer them while they work.
export class OwnChats {
  constructor({ live, sync, carriedOnHere }) { Object.assign(this, { live, sync, carriedOnHere, engine: live.engine }); }

  // A finished one stays until its turn is on record, so it never blinks out of view on the other side.
  working(run) {
    if (run.mode !== 'live' || run.kind === 'landing' || run.remote && !this.carriedOnHere(run)) return false;
    return !terminal.has(run.status) || shareable(run) && Date.now() - Date.parse(run.finishedAt) < settlingMs && !this.sync.records.get('turn', run.id);
  }
  find(id) { return this.engine.runs.find(run => run.id === id && this.working(run)) ?? null; }

  views() {
    const runs = this.engine.runs.filter(run => this.working(run)).slice(0, limit);
    if (!runs.length) return [];
    const projects = this.sync.projectsByRun();
    return runs.map(run => this.view(run, projects.get(run.id) ?? null));
  }

  view(run, project = null) {
    const root = rootOf(run, new Map(this.engine.runs.map(item => [item.id, item]))), previous = run.previousRunId ?? run.shared?.previous;
    const chat = (previous && this.sync.threadOfRun(previous)?.id) ?? root.shared?.chatId ?? (root === run ? null : root.id), repository = this.live.savedProjects().find(item => item.id === run.projectId)?.name ?? null;
    return { id: run.id, title: redact(run.title), input: redact(run.input ?? ''), chat, from: this.sync.device.name, createdAt: Date.parse(run.createdAt), phase: 'running', project, repository, run: runView(run) };
  }

  async command(run, kind, input) {
    const actions = { stop: () => this.engine.cancel(run.id, 'Stopped from another device.'), answer: () => this.live.interactions.answer(run.id, input), message: () => this.live.interrupt(run.id, { input: input.input }) };
    if (!Object.hasOwn(actions, kind)) throw new InputError('Unsupported command.');
    const next = await actions[kind]();
    this.engine.store.save();
    return this.view(kind === 'message' ? next : run);
  }
}

const validView = view => idShape.test(view?.id ?? '') && (view.chat === null || idShape.test(view.chat)) && typeof view.title === 'string' && typeof view.input === 'string' && Number.isSafeInteger(view.createdAt) && idShape.test(view.run?.id ?? '');

// What the other computers of this profile are working on, as each of them last said. Nothing here can steer them.
export class Visitors {
  known = new Map();
  put(device, views) { this.known.set(device.id, { name: device.name, at: Date.now(), views: (Array.isArray(views) ? views : []).slice(0, limit).filter(validView) }); }
  list(except) {
    return [...this.known].filter(([id, { at }]) => id !== except && Date.now() - at < visitMs).flatMap(([, { name, views }]) => views.map(view => ({ ...view, phase: 'running', from: name, device: deviceName(view.device) ?? name, watch: true })));
  }
  forget(id) { this.known.delete(id); }
}
