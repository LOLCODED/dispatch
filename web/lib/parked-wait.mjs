import { isGoing, leftText } from './jobs.mjs';

const known = (after, jobs) => after.flatMap(id => jobs.find(job => job.id === id) ?? []);

// "“Copy the drive” is done", or how many of them.
export function waitText(after, jobs) {
  const names = known(after, jobs).map(job => job.name);
  if (after.length === 1) return names.length ? `“${names[0]}” is done` : 'the background job is done';
  return `${after.length === 2 ? 'both' : `all ${after.length}`} background jobs are done`;
}
// Only what the jobs themselves say. One that has not begun, or does not count, leaves the end open.
export function waitLeft(after, jobs) {
  const going = known(after, jobs).filter(isGoing), firsts = going.filter(job => job.state === 'waiting').map(job => jobs.find(first => first.id === job.after));
  const minutes = [...going, ...firsts].flatMap(job => job?.minutesLeft ?? []);
  if (!going.length) return 'It has ended';
  if (!minutes.length) return '';
  return `${going.every(job => job.minutesLeft) ? '' : 'at least '}${leftText(Math.max(...minutes))}`;
}
export const stillWaits = (after, jobs) => known(after ?? [], jobs).some(isGoing);
export const jobsToWaitFor = (plan, jobs) => stillWaits(plan.after, jobs) ? plan.after : jobs.filter(job => job.chat === plan.chat && isGoing(job)).map(job => job.id);
