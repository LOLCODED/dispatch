import { clockIn, hasEnded, localZone, nextDue, scheduleText, validZone, weekdayTimes } from './workflow-schedule.mjs';
export { clockIn, localZone, validZone, weekdayTimes };

// Shared by the editor and scheduler. Only a check sends instructions to a provider.
export const workflowSources = {
  reviews: { label: 'Pull request reviews', observe: 'Check tracked pull requests for failed checks and requested changes.', active: 'Attempt up to two local repairs for eligible primary pull requests.' },
  tickets: { label: 'Ticket queue', observe: 'Identify an eligible assignment from the connected queue.', active: 'Start one eligible assignment with a single owner.' },
  briefing: { label: 'Engineering briefing', observe: 'Summarize recorded decisions, work in progress and review requests without a provider.' },
  alerts: { label: 'Service alerts', observe: 'Find an unhandled alert from the connected source.', active: 'Investigate one alert with a read-only provider.' },
  check: { label: 'Check or task', observe: 'Record the planned investigation without calling a provider.', active: 'Ask an agent to look and report. It only reads files.', acts: 'Ask an agent to do it. It may run commands and change things.' },
};
export const workflowKey = w => [w.workspaceId ?? w.projectId, w.source, w.id ?? ''].join(':');
export const workflowTitle = w => w.title || w.prompt || workflowSources[w.source].label;
export const workflowAction = w => w.remind ? 'Tell you. No agent starts.' : workflowSources[w.source][w.mode === 'active' && w.acts ? 'acts' : w.mode] ?? workflowSources[w.source].observe;
export function needsAttention(task) {
  if (task?.supersededBy) return false;
  return Boolean(task?.pendingRequest || ['failed', 'blocked', 'interrupted', 'budget_exceeded'].includes(task?.status) ||
    ['findings', 'incomplete'].includes(task?.reviewOutcome));
}
export function timing(w) {
  if (w.trigger === 'manual') return 'Manual only';
  if (w.trigger === 'webhook') return 'Signed webhook';
  const hybrid = w.trigger === 'hybrid';
  const schedule = w.source === 'reviews' ? (hybrid ? 'Every 30 minutes' : 'Every 5 minutes') : scheduleText(w);
  return (hybrid ? 'Webhook + ' : '') + schedule;
}

// Paused and Active are the owner's choice; the other two are how a schedule ends.
export function workflowState(w, now = new Date()) {
  if (w.finished) return 'Finished';
  if (hasEnded(w, clockIn(w.zone, now))) return 'Ended';
  return w.paused ? 'Paused' : w.mode === 'active' ? 'Active' : 'Observing';
}
export const nextRun = (w, now = new Date()) => w.paused ? null : nextDue(w, clockIn(w.zone, now));

const request = /^(?:please\s+)?(?:(?:create|make|add|set up|build) (?:a |an |a new |new )?workflow\b(?:\s+(?:to|for|that))?|\/workflow\b)[:\s-]*/i;
export function workflowRequest(text) {
  const line = text.trim();
  if (request.test(line)) return line.replace(request, '');
  return null;
}

export function suggestWorkflow(text) {
  const source = /\bbrief(?:ing)?\b/i.test(text) ? 'briefing'
    : /\b(?:tickets?|assignments?|work items?)\b/i.test(text) ? 'tickets'
    : /\b(?:prs?|pull requests?)\b/i.test(text) && !/\b(?:incoming|new)\b/i.test(text) ? 'reviews'
    : 'check';
  const time = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/i) ??
    text.match(/\b(1[0-2]|0?[1-9])()\s*(am|pm)\b/i);
  const hour = time && (time[3] ? Number(time[1]) % 12 + (/pm/i.test(time[3]) ? 12 : 0) : Number(time[1]));
  const daily = source !== 'reviews' && /\b(?:daily|every day|every morning|each morning)\b/i.test(text);
  const scheduled = time || daily || /\b(?:morning|weekdays?|monitor|watch)\b/i.test(text);
  return { source, trigger: scheduled ? 'schedule' : 'manual', mode: source === 'check' ? 'active' : 'observe',
    ...(daily && { daily: true }),
    ...(time && source !== 'reviews' && { times: [String(hour).padStart(2, '0') + ':' + (time[2] || '00')] }) };
}
