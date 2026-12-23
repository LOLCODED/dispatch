// Shared by the editor and scheduler. Only the read-only check sends instructions to a provider.
export const workflowSources = {
  reviews: { label: 'Pull request reviews', observe: 'Check tracked pull requests for failed checks and requested changes.', active: 'Attempt up to two local repairs for eligible primary pull requests.' },
  tickets: { label: 'Ticket queue', observe: 'Identify an eligible assignment from the connected queue.', active: 'Start one eligible assignment with a single owner.' },
  briefing: { label: 'Engineering briefing', observe: 'Summarize recorded decisions, work in progress and review requests without a provider.' },
  alerts: { label: 'Service alerts', observe: 'Find an unhandled alert from the connected source.', active: 'Investigate one alert with a read-only provider.' },
  check: { label: 'Read-only investigation', observe: 'Record the planned investigation without calling a provider.', active: 'Ask a provider to investigate and report evidence. No code changes.' },
};
export const weekdayTimes = { tickets: ['09:00', '12:30', '16:00'], alerts: ['08:30'], briefing: ['08:30'], check: ['09:00'] };
export const workflowKey = w => [w.workspaceId ?? w.projectId, w.source, w.id ?? ''].join(':');
export const workflowAction = w => workflowSources[w.source][w.mode] ?? workflowSources[w.source].observe;
export function needsAttention(task) {
  return Boolean(task?.pendingRequest || ['failed', 'blocked', 'interrupted', 'budget_exceeded'].includes(task?.status) ||
    ['findings', 'incomplete'].includes(task?.reviewOutcome));
}
export function timing(w) {
  if (w.trigger === 'manual') return 'Manual only';
  if (w.trigger === 'webhook') return 'Signed webhook';
  const hybrid = w.trigger === 'hybrid';
  const schedule = w.source === 'reviews' ? (hybrid ? 'Every 30 minutes' : 'Every 5 minutes')
    : (w.daily ? 'Daily at ' : 'Weekdays at ') + (w.times ?? weekdayTimes[w.source]).join(', ');
  return (hybrid ? 'Webhook + ' : '') + schedule;
}

const request = /^(?:please\s+)?(?:(?:create|make|add|set up|build) (?:a |an |a new |new )?workflow\b(?:\s+(?:to|for|that))?|\/workflow\b)[:\s-]*/i;
export function workflowRequest(text) {
  const line = text.trim();
  if (request.test(line)) return line.replace(request, '');
  if (/^(?:monitor|watch)\b.*\b(?:tickets?|assignments?|infrastructure|operations|alerts?|builds?|prs?|pull requests?)\b/i.test(line)) return line;
  if (/^(?:every (?:weekday|morning|day)|each morning|on weekdays)\b/i.test(line) ||
      /^(?:monitor|review|check|prepare|investigate|watch)\b.*\b(?:every (?:weekday|morning|day)|on weekdays|each morning|incoming (?:prs|pull requests)|whenever|on a schedule)\b/i.test(line)) return line;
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
  return { source, trigger: scheduled ? 'schedule' : 'manual', mode: 'observe',
    ...(daily && { daily: true }),
    ...(time && source !== 'reviews' && { times: [String(hour).padStart(2, '0') + ':' + (time[2] || '00')] }) };
}

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export function validZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return typeof zone === 'string'; } catch { return false; }
}
// A date whose local clock reads what the clock in that zone reads, so a schedule keeps its hours on a server elsewhere.
export function clockIn(zone, now) {
  if (!zone) return now;
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const part = Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  return new Date(part.year, part.month - 1, part.day, part.hour, part.minute);
}
