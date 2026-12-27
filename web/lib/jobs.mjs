import { textMatches } from './list-view.mjs';

const broken = new Set(['failed', 'lost']), going = new Set(['running', 'waiting']);
export const isGoing = job => going.has(job.state);
export const needsOwner = job => broken.has(job.state) && !job.seen;
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

// Trouble first, then what ends next, then what waits.
const rank = job => needsOwner(job) ? 0 : job.state === 'running' ? 1 : job.state === 'waiting' ? 2 : 3;
export const orderJobs = jobs => [...jobs].sort((a, b) => rank(a) - rank(b) || (a.minutesLeft ?? Infinity) - (b.minutesLeft ?? Infinity) || (rank(a) === 3 ? String(b.finishedAt).localeCompare(String(a.finishedAt)) : String(a.at).localeCompare(String(b.at))));

export function amountText({ state, progress, minutesLeft }) {
  if (state === 'waiting') return 'Waiting';
  const amount = progress && (progress.percent ? `${progress.done}%` : `${progress.done.toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}`);
  if (state !== 'running') return amount && state !== 'done' ? `Got to ${amount}` : '';
  return [amount, minutesLeft && leftText(minutesLeft)].filter(Boolean).join(' · ');
}
export function leftText(minutes) {
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
}
const stateWords = { running: 'Running', waiting: 'Waiting', done: 'Done', failed: 'Failed', lost: 'Ended without a result', skipped: 'Not started', stopped: 'Stopped' };
export const stateText = job => stateWords[job.state] ?? 'Ended';

// What the strip above the message box is about: what goes on, and what ended and was not seen yet.
export const inStrip = job => isGoing(job) || !job.seen && !['stopped', 'skipped'].includes(job.state);

// One line, however many there are.
export function stripLine(jobs) {
  const bad = jobs.filter(needsOwner), running = jobs.filter(job => job.state === 'running'), waiting = jobs.filter(job => job.state === 'waiting');
  const rest = [running.length && `${running.length} running`, waiting.length && `${waiting.length} waiting`].filter(Boolean).join(' · ');
  if (bad.length) return { tone: 'bad', title: bad.length === 1 ? `${bad[0].name} failed` : `${bad.length} jobs failed`, detail: rest };
  if (!running.length && !waiting.length) return { tone: 'good', title: jobs.length === 1 ? `${jobs[0].name} finished` : `${plural(jobs.length, 'job')} finished`, detail: '' };
  if (running.length + waiting.length === 1) { const [job] = [...running, ...waiting]; return { tone: 'live', title: job.name, detail: amountText(job) }; }
  const next = orderJobs(running).find(job => job.minutesLeft);
  return { tone: 'live', title: rest, detail: next ? `Next to finish: ${next.name}, ${leftText(next.minutesLeft)}` : '' };
}

const taskStates = { running: 'running', completed: 'done', failed: 'failed', stopped: 'stopped' };
// An agent's own background commands look the same, but only the agent can end them, and they go when its turn does.
export const turnTasks = run => (run.background ?? []).map(task => ({ ...task, runId: run.id, state: taskStates[task.state] ?? 'stopped', withTurn: true, seen: true }));

// Jobs of one purpose stay together, where the first of them began.
export function jobPlaces(jobs) {
  const groups = new Map();
  for (const job of jobs) { const key = job.group ?? job.id; groups.set(key, [...groups.get(key) ?? [], job]); }
  return [...groups.values()].map(group => ({ at: group[0].at, jobs: group }));
}
// What began at one place in the chat: a card for each purpose, and one for everything without a name of its own.
export function jobCards(places) {
  const alone = places.filter(({ jobs: [job] }) => !job.group).flatMap(({ jobs }) => jobs), named = places.filter(({ jobs: [job] }) => job.group).map(({ jobs }) => ({ id: jobs[0].id, title: jobs[0].group, jobs }));
  return [...named, ...(alone.length ? [{ id: alone[0].id, title: alone.length === 1 ? alone[0].name : plural(alone.length, 'background job'), jobs: alone }] : [])];
}
export function cardCounts(jobs) {
  const of = (...states) => jobs.filter(job => states.includes(job.state)).length;
  return { done: of('done'), bad: of('failed', 'lost'), running: of('running'), idle: of('waiting', 'skipped', 'stopped'), going: jobs.some(isGoing) };
}

const today = (job, now) => job.finishedAt && new Date(job.finishedAt).toDateString() === now.toDateString();
export const filters = [
  { id: 'needs', label: 'Needs you', shows: needsOwner }, { id: 'running', label: 'Running', shows: job => job.state === 'running' }, { id: 'waiting', label: 'Waiting', shows: job => job.state === 'waiting' },
  { id: 'finished', label: 'Finished today', shows: (job, now) => job.state === 'done' && today(job, now) },
];
// Without a filter: everything that still matters, wherever it runs.
export function shownJobs(jobs, { filter, query = '', now = new Date() } = {}) {
  const only = filters.find(item => item.id === filter)?.shows ?? (query ? () => true : job => isGoing(job) || needsOwner(job));
  return orderJobs(jobs.filter(job => only(job, now) && textMatches([job.name, job.group, job.chatTitle, job.device], query.trim().toLowerCase())));
}
