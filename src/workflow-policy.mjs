import { isDeepStrictEqual } from 'node:util';
import { InputError } from './engine.mjs';
import { clockTime } from './schedule-import.mjs';
import { ticketConnections } from './ticket-sources.mjs';
import { scheduleFields, validZone } from './workflow-schedule.mjs';
import { workflowKey, workflowSources } from './workflow-definition.mjs';

const maxTimes = 24, everyMinutes = { min: 5, max: 1440 }, everyDaysMax = 366, textLimits = { title: 100, prompt: 4000, success: 500, command: 2000 };
const known = new Set([...scheduleFields, 'workspaceId', 'projectId', 'source', 'mode', 'connector', 'connectionId', 'catchup', 'paused', 'finished', 'notify', 'id', 'title', 'prompt', 'success', 'command', 'acts', 'onTime', 'execution', 'remind', 'ends']);

// Older policies remain bound to their original repository until removed.
// A workspace owns one queue. Its connector reads through a permitted
// connection. PR monitoring follows each run's own delivery connection.
export function workflowProjects(live, policy) {
  const { workspaceId, projectId } = policy;
  if (!workspaceId) return live.projects.filter(p => p.id === projectId);
  const group = live.settingsRegistry.get('desktop.workspaces').find(item => item.id === workspaceId);
  return live.router.saved.filter(p => workspaceId === 'all' || group && (!group.projectIds.length || group.projectIds.includes(p.id)));
}

export function queueReader(live, policy, members) {
  const connector = live.registry.get(policy.connector);
  if (!connector || live.registry.hook(connector.id, 'workflow.scan')?.access !== 'read' ||
      live.registry.hook(connector.id, 'ticket.read')?.access !== 'read') return;
  const source = ticketConnections(live, connector, members, policy.workspaceId === 'all')
    .find(item => item.key === policy.connectionId);
  if (source && (source.read || policy.mode === 'observe')) return source.project;
}
export const queuePolicy = entry => entry?.source === 'tickets' && entry.workspaceId &&
  typeof entry.connectionId === 'string' && entry.connectionId.startsWith('queue-');

// The settings API, CLI and approved tool changes all follow the same two steps.
// Only a separate, explicit resume of an unchanged definition may start it.
export function savedPolicies(live, values, previous) {
  if (!Array.isArray(values) || values.length > 100) throw new InputError('Supply up to 100 workflows.');
  const prior = new Map(previous.map(w => [workflowKey(w), w]));
  const seen = new Set();
  return values.map(entry => {
    const key = workflowKey(entry ?? {});
    if (seen.has(key)) throw new InputError('Choose one workflow per workspace and source.');
    seen.add(key);
    const current = prior.get(key);
    // An unavailable connection must never prevent pausing or deleting a workflow.
    if (current && isDeepStrictEqual(current, entry)) return current;
    if (current && isDeepStrictEqual({ ...current, paused: true }, entry)) return entry;
    const [policy] = policies(live, [entry]);
    const { paused, finished, ...definition } = current ?? {};
    if (paused && entry.paused === false && isDeepStrictEqual(policy, definition)) return policy;
    return { ...policy, paused: true };
  });
}

const refuse = message => { throw new InputError(message); };
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const wholeNumbers = (list, valid, max) => Array.isArray(list) && list.length > 0 && list.length <= max && list.every(item => Number.isInteger(item) && valid(item));
const inOrder = list => [...new Set(list)].sort((a, b) => a - b);
const isText = (value, limit) => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;

function schedule(entry) {
  const { times, daily, days, monthDays, every, between, everyDays, from, until, zone } = entry, set = name => entry[name] !== undefined;
  if (entry.source === 'reviews' && scheduleFields.some(name => set(name) && !['zone', 'trigger'].includes(name))) refuse('Pull request reviews keep their own schedule.');
  if (set('daily') && typeof daily !== 'boolean') refuse('Choose daily or weekday timing for a timed workflow.');
  if (set('zone') && !validZone(zone)) refuse('Choose a known time zone.');
  if (set('times') && (!Array.isArray(times) || !times.length || times.length > maxTimes || !times.every(clockTime))) refuse(`Choose up to ${maxTimes} local times a day, such as 09:00.`);
  if (set('days') && !wholeNumbers(days, day => day >= 0 && day <= 6, 7)) refuse('Choose days from 0 (Sunday) to 6 (Saturday).');
  if (set('monthDays') && !wholeNumbers(monthDays, day => day >= -28 && day <= 31 && day !== 0, 31)) refuse('Choose days of the month from 1 to 31, or -1 for the last one.');
  if (set('every') && !(Number.isInteger(every) && every >= everyMinutes.min && every <= everyMinutes.max)) refuse('Repeat every 5 to 1,440 minutes.');
  if (set('every') && set('times')) refuse('Choose set times or a repeat every so many minutes, not both.');
  if (set('between') && !(set('every') && Array.isArray(between) && between.length === 2 && between.every(clockTime) && between[0] < between[1])) refuse('Give the first and last time of the day for a repeat, such as 09:00 and 17:00.');
  if (set('everyDays') && !(Number.isInteger(everyDays) && everyDays >= 2 && everyDays <= everyDaysMax && set('from') && !set('days') && !set('monthDays') && !daily)) refuse('Repeat every 2 to 366 days, counted from a first date and without other days.');
  if ([from, until].some(date => date !== undefined && !isDate(date)) || from && until && until < from) refuse('Give dates as YYYY-MM-DD, the last one not before the first.');
  return {
    ...(times && { times: [...new Set(times)].sort() }), ...(daily && { daily }), ...(days && { days: inOrder(days) }), ...(monthDays && { monthDays: inOrder(monthDays) }),
    ...(every && { every }), ...(between && { between: [...between] }), ...(everyDays && { everyDays }), ...(from && { from }), ...(until && { until }), ...(zone && { zone }),
  };
}

function task(entry) {
  const { id, title, prompt, success, command, acts, onTime, execution, remind, ends } = entry;
  if (entry.source !== 'check') {
    if (id !== undefined) refuse('Unexpected workflow ID.');
    if ([title, prompt, success, command, acts, onTime, execution, remind, ends].some(value => value !== undefined)) refuse('Only a check or task has its own instructions.');
    return {};
  }
  if (typeof id !== 'string' || !/^[a-f0-9-]{1,64}$/.test(id) || !isText(prompt, textLimits.prompt) || !isText(success, textLimits.success)) refuse('Supply an investigation and its success criteria.');
  if (title !== undefined && !isText(title, textLimits.title)) refuse('Give a title of up to 100 characters.');
  if ([acts, onTime, remind, ends].some(value => value !== undefined && typeof value !== 'boolean')) refuse('Choose yes or no for what this may do.');
  if (command !== undefined && !(isText(command, textLimits.command) && acts)) refuse('A command that runs first needs up to 2,000 characters and permission to run commands.');
  if (remind && (acts || command || execution || ends)) refuse('A reminder only tells the operator something. It runs nothing.');
  if (execution !== undefined && ![execution?.provider, execution?.model].every(value => isText(value, 100))) refuse('Choose a provider and model.');
  return {
    id, ...(title && { title: title.trim() }), prompt: prompt.trim(), success: success.trim(), ...(command && { command: command.trim() }), ...(acts && { acts }), ...(onTime && { onTime }), ...(remind && { remind }), ...(ends && { ends }),
    ...(execution && { execution: { provider: execution.provider, model: execution.model, ...(execution.effort && { effort: String(execution.effort) }) } }),
  };
}

function catchupOf({ source, catchup }) {
  if (catchup === undefined) return {};
  if (source !== 'reviews' || !catchup || ![catchup.daily, catchup.weekdays].every(times => Array.isArray(times) && times.length <= 12 && times.every(clockTime))) refuse('Invalid review catch-up schedule.');
  return { catchup: { daily: [...catchup.daily], weekdays: [...catchup.weekdays] } };
}

function place(live, entry) {
  const { projectId, workspaceId, source, mode, connector, connectionId, trigger } = entry, local = ['briefing', 'check'].includes(source), queue = !local && source !== 'reviews';
  if (local && (!workspaceId || (source === 'briefing' && mode !== 'observe'))) refuse('Choose a workspace and supported mode.');
  if (trigger !== undefined && (!['manual', 'schedule', 'hybrid', 'webhook'].includes(trigger) || ((local || source === 'alerts') && !['manual', 'schedule'].includes(trigger)))) refuse('Choose a supported workflow trigger.');
  const members = workflowProjects(live, entry);
  const missing = local ? workspaceId !== 'all' && !members.length : queuePolicy(entry) ? !queueReader(live, entry, members) : !members.length || (workspaceId && queue && !members.some(project => project.id === connectionId));
  if (missing || !Object.hasOwn(workflowSources, source) || !['observe', 'active'].includes(mode)) refuse('Choose one workflow per workspace and source, with an available connection.');
  const scan = queue && live.registry.hook(connector, 'workflow.scan');
  if (queue && (!scan || scan.access === 'write')) refuse('Choose an installed queue connector.');
  return { ...(workspaceId ? { workspaceId, ...(queue && { connectionId }) } : { projectId }), ...(trigger && { trigger }), source, mode, ...(queue && { connector }) };
}

function policyFrom(live, entry) {
  const unknown = Object.keys(entry).filter(name => !known.has(name) && entry[name] !== undefined);
  if (unknown.length) refuse(`Unknown workflow setting: ${unknown.join(', ')}. Nothing was saved.`);
  if (['paused', 'finished'].some(name => entry[name] !== undefined && typeof entry[name] !== 'boolean')) refuse('Invalid pause state.');
  if (entry.notify !== undefined && !['attention', 'always', 'never'].includes(entry.notify)) refuse('Choose a notification preference.');
  return {
    ...place(live, entry), ...catchupOf(entry), ...schedule(entry), ...(entry.paused && { paused: true }), ...(entry.paused && entry.finished && { finished: true }),
    ...(entry.notify && { notify: entry.notify }), ...task(entry),
  };
}

export function policies(live, values) {
  if (!Array.isArray(values) || values.length > 100) throw new InputError('Supply up to 100 workflows.');
  const keys = new Set();
  return values.map(value => {
    const entry = value ?? {}, key = workflowKey(entry);
    if (keys.has(key)) refuse('Choose one workflow per workspace and source, with an available connection.');
    keys.add(key);
    return policyFrom(live, entry);
  });
}

const running = policy => !policy.paused && policy.source !== 'reviews';
const planOf = policy => JSON.stringify(scheduleFields.map(name => policy[name]));
// A workflow counts from the moment it was started or moved, so one resumed at three does not run for nine o'clock.
export function noteStarts(state, previous = [], now = new Date()) {
  const before = new Map(previous.filter(running).map(policy => [workflowKey(policy), planOf(policy)])), since = state.workflowSince ?? {};
  state.workflowSince = Object.fromEntries((state.workflows ?? []).filter(running).flatMap(policy => {
    const key = workflowKey(policy), at = before.get(key) === planOf(policy) ? since[key] : now.toISOString();
    return at ? [[key, at]] : [];
  }));
}
export const noteAllStarts = (state, now) => noteStarts(state, [], now);
