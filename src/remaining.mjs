import { readMessage } from './agent-message.mjs';

// Work an agent can pick up later, and what only the operator can do. Only the first can be saved as a task.
export const remainingMarker = 'DISPATCH_REMAINING:', yoursMarker = 'DISPATCH_YOURS:';
const end = /^[*_#\s]*(?:DISPATCH_[A-Z]+\b|notes for next time\b)/i;
const maxItems = 12, maxItemLength = 500;

export const remainingWork = text => readMessage(text).remaining;
export const operatorSteps = text => readMessage(text).yours;

const blockedLine = /^[*_\s]*DISPATCH_BLOCKED:/;
export function withoutBlocked(text) {
  const kept = [];
  let skipping = false;
  for (const line of String(text ?? '').split('\n')) {
    if (blockedLine.test(line)) skipping = true;
    else if (skipping && end.test(line)) skipping = false;
    if (!skipping) kept.push(line);
  }
  return kept.join('\n').trim();
}

const listStart = /^[*_\s]*DISPATCH_(?:REMAINING|YOURS):/m;
const section = (marker, items) => items.length ? `${marker}\n${items.slice(0, maxItems).map(item => `- ${item.slice(0, maxItemLength)}`).join('\n')}` : '';

export function asIsReport(summary, question) {
  const text = withoutBlocked(summary), { remaining, yours } = readMessage(text), start = text.search(listStart);
  const open = String(question ?? '').trim().split('\n')[0].trim();
  return [(start < 0 ? text : text.slice(0, start)).trim(), section(remainingMarker, remaining), section(yoursMarker, [...(open ? [`Open question: ${open}`] : []), ...yours])].filter(Boolean).join('\n\n');
}
export const openRemaining = run => run?.status === 'ready' && !run.supersededBy && Boolean(run.remaining?.items?.length) && !run.remaining.resolution;
export const openYours = run => run?.status === 'ready' && !run.supersededBy && Boolean(run.yours?.items?.length);

export function remainingTaskInput(run) {
  return [`Build the work left over from "${run.title}":`, ...run.remaining.items.map(item => `- ${item}`), '', run.branch ? `That task's tested changes are on branch ${run.branch}; land them first if this work builds on them.` : `That task's tested changes are in ${run.workspace}.`].join('\n');
}
