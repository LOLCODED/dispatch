import { InputError } from '../engine.mjs';
import { pictureType } from './picture.mjs';

export const declined = 'Not now';
const largest = 4_000_000, quietMs = 90_000;

// A window the operator picks in the picker of their own browser. dispatch gets its pictures and nothing else of it.
export class SharedWindows {
  constructor(jobs) { this.jobs = jobs; this.seen = new Map(); }

  async ask(run, { name, signal }) {
    const { live } = this.jobs;
    if (live.isAway(run)) throw new InputError('The operator is away and cannot choose a window. Go on without it.');
    const window = { name, reason: `May this chat see ${name}? You choose the window, and the agent can only look at it.` };
    const answered = live.interactions.request(run, { kind: 'window', source: 'window', questions: [{ id: 'window', header: 'Show a window', question: window.reason, options: [{ label: declined, description: 'Go on without it.' }] }], window }, signal);
    const request = run.interactions.at(-1), { job, answers } = await answered;
    request.window.state = job ? 'shown' : 'declined'; live.engine.store.saveSoon();
    if (job) return { shown: true, id: job, note: 'Look at it with read and this id, as often as you need. It ends when the operator stops it.' };
    const said = answers.window.answers[0];
    return said === declined ? { shown: false, note: 'The operator does not want this now. Go on without it.' } : { shown: false, operator: said };
  }

  start(runId, { requestId, name }) {
    const { live } = this.jobs, run = live.engine.get(runId), waiting = requestId === undefined ? null : live.interactions.pending.get(runId);
    if (requestId !== undefined && (!waiting?.request?.window || waiting.request.id !== requestId)) throw new InputError('This is no longer asked.', 409);
    const job = this.jobs.showWindow(run, waiting?.request.window.name ?? name);
    this.seen.set(job.id, Date.now());
    waiting?.finish('answered', { job: job.id });
    return { id: job.id };
  }

  async frame(id, data) {
    const path = this.jobs.windowPicture(id), bytes = typeof data === 'string' && data.length < largest * 1.4 ? Buffer.from(data, 'base64') : null;
    if (!bytes || pictureType(bytes) !== 'image/jpeg') throw new InputError('That is not a picture.');
    this.seen.set(id, Date.now());
    await this.jobs.keepPicture(path, bytes);
    return { ok: true };
  }

  // The page that shares was closed when nothing arrives any more.
  isQuiet(id) {
    if (!this.seen.has(id)) this.seen.set(id, Date.now());
    return Date.now() - this.seen.get(id) > quietMs;
  }
  forget(id) { this.seen.delete(id); }
}
