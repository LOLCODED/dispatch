import { isOver } from '../chat-reader.mjs';
import { InputError } from '../engine.mjs';
import { isOpen } from './tool.mjs';

export const lookMs = 10_000;
const good = new Set(['Ready for review', 'Plan ready']), stopped = new Set(['Cancelled', 'Interrupted']), broken = new Set(['failed', 'lost']);

function chatOutcome({ state, jobs = [] }, since) {
  const going = jobs.filter(isOpen), bad = jobs.find(job => broken.has(job.state) && job.finishedAt > since);
  if (going.length || !isOver(state)) return { state: 'running', ...(going.length === 1 && { progress: going[0].progress, startedAt: going[0].startedAt }) };
  if (bad) return { state: 'failed', problem: `${bad.name}: ${bad.problem ?? 'it failed'}` };
  if (good.has(state)) return { state: 'done' };
  return stopped.has(state) ? { state: 'stopped' } : { state: 'failed', problem: state === 'Needs decision' ? 'It needs an answer there.' : 'It did not finish.' };
}

// How another chat, or one of its jobs, is doing. It is asked where it runs, so nothing is guessed.
export async function lookElsewhere(reader, { ref, job: id }, since = new Date().toISOString()) {
  const talk = await reader.open(ref);
  if (talk.kind !== 'chat' || !talk.state) throw new InputError('The device that runs this chat cannot be reached from here now.', 409);
  const about = { ref: talk.ref, device: talk.device, away: Boolean(talk.origin) };
  if (!id) return { ...about, name: talk.title, ...chatOutcome(talk, since) };
  const job = talk.jobs?.find(item => item.id === id);
  if (!job) throw new InputError('That chat has no such job.', 404);
  const { name, state, progress, startedAt, problem } = job;
  return { ...about, name, state: isOpen(job) ? 'running' : state, progress, startedAt, problem };
}
export const isGone = error => error.unsupported === true || error.status === 404;
