import { needsAttention } from '../../src/workflow-definition.mjs';
import { activeStatuses } from '../../src/board-state.mjs';
import { amountText, isGoing, leftText, needsOwner, orderJobs } from './jobs.mjs';
import { textMatches } from './list-view.mjs';

const dayMs = 86_400_000, asking = new Set(['due', 'missed', 'stuck']);
export const planAsks = plan => asking.has(plan.state) || plan.state === 'started' && Boolean(needsAttention(plan.run));
const planWorks = plan => plan.state === 'started' && !planAsks(plan) && activeStatuses.has(plan.run?.status);
const isRecent = (job, now) => isGoing(job) || needsOwner(job) || now - Date.parse(job.finishedAt) < dayMs;

// Jobs that wait for each other, or share a purpose, and the plan that waits for them are one flow.
function linked(jobs, plans) {
  const parent = new Map(), top = key => { while (parent.has(key)) key = parent.get(key); return key; };
  const join = (one, other) => { const [a, b] = [top(one), top(other)]; if (a !== b) parent.set(a, b); };
  for (const job of jobs) { if (job.after) join(job.id, job.after); if (job.group) join(job.id, JSON.stringify([job.device, job.chat, job.group])); }
  for (const plan of plans) for (const id of plan.after ?? []) join(plan.id, id);
  const flows = new Map(), of = key => { if (!flows.has(key)) flows.set(key, { jobs: [], plans: [] }); return flows.get(key); };
  for (const job of jobs) of(top(job.id)).jobs.push(job);
  for (const plan of plans) of(top(plan.id)).plans.push(plan);
  return [...flows.values()];
}

function sectionOf({ jobs, plans }) {
  if (jobs.some(needsOwner) || plans.some(planAsks)) return 'needs';
  if (jobs.some(isGoing) || plans.some(planWorks)) return 'now';
  return plans.some(plan => plan.state === 'waiting') ? 'next' : 'done';
}
function titleOf({ jobs, plans }) {
  const [first = plans[0]] = jobs, groups = new Set(jobs.map(job => job.group));
  if (jobs.length === 1 && !plans.length) return first.name;
  return groups.size === 1 && first.group || first.chatTitle || first.name;
}
function describe(parts) {
  const jobs = parts.jobs.toSorted((a, b) => String(a.at).localeCompare(String(b.at))), all = { ...parts, jobs }, [first = parts.plans[0]] = jobs;
  return { ...all, id: first.id, title: titleOf(all), section: sectionOf(all), device: first.device, staysOn: first.staysOn, chatTitle: first.chatTitle, href: first.href };
}

const endsIn = flow => Math.max(0, ...flow.jobs.map(job => job.minutesLeft ?? 0)) || Infinity;
const startsAt = flow => flow.plans.find(plan => plan.at)?.at ?? '9';
const endedAt = flow => flow.jobs.map(job => job.finishedAt ?? '').sort().at(-1) ?? '';
const orders = { now: (a, b) => endsIn(a) - endsIn(b) || 0, next: (a, b) => startsAt(a).localeCompare(startsAt(b)), done: (a, b) => endedAt(b).localeCompare(endedAt(a)) };

export function flowsFrom(jobs, plans = [], now = Date.now()) {
  return linked(jobs.filter(job => isRecent(job, now)), plans.filter(plan => plan.state !== 'offered')).map(describe);
}
export const inSection = (flows, section) => flows.filter(flow => flow.section === section).sort(orders[section]);
export const flowMatches = (flow, query) => textMatches([flow.title, flow.chatTitle, flow.device, ...flow.jobs.flatMap(job => [job.name, job.group]), ...flow.plans.flatMap(plan => plan.steps.map(step => step.name))], query.trim().toLowerCase());

const isOver = job => !isGoing(job) && !needsOwner(job);
// How far it is, in a few words, and as a share for the bar.
export function flowAmount({ jobs, plans }) {
  const over = jobs.filter(isOver).length, total = jobs.length + plans.length, running = jobs.filter(job => job.state === 'running'), left = Math.max(0, ...running.map(job => job.minutesLeft ?? 0));
  const share = jobs.reduce((sum, job) => sum + (isOver(job) ? 1 : job.progress ? job.progress.done / job.progress.total : 0), 0) / total;
  if (total === 1) return { text: amountText(jobs[0] ?? {}), share };
  const place = running.length > 1 ? `${over} of ${total} done` : `Step ${Math.min(over + 1, total)} of ${total}`;
  return { text: [place, left && leftText(left)].filter(Boolean).join(', '), share };
}
// In the order they happen. A long one opens on what still matters.
export function shownSteps(jobs, { all, first }) {
  if (all || jobs.length <= first) return jobs;
  const kept = new Set(orderJobs(jobs).slice(0, first));
  return jobs.filter(job => kept.has(job));
}
