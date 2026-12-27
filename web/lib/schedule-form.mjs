import { dateText, weekdayTimes } from '../../src/workflow-schedule.mjs';

// The editor's words for a schedule, and the fields each of them owns.
export const repeatKinds = { weekdays: 'Weekdays', daily: 'Every day', days: 'Chosen days', every: 'Every few minutes or hours', weeks: 'Every few days or weeks', month: 'Every month' };
const owned = ['daily', 'days', 'monthDays', 'every', 'between', 'everyDays', 'from'];
export const everyChoices = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720];
export const everyLabel = minutes => minutes < 60 ? `${minutes} minutes` : minutes % 60 ? `${minutes} minutes` : minutes === 60 ? 'hour' : `${minutes / 60} hours`;

export function kindOf(w) {
  if (w.every) return 'every';
  if (w.everyDays) return 'weeks';
  if (w.monthDays) return w.days ? 'mixed' : 'month';
  return w.days ? 'days' : w.daily ? 'daily' : 'weekdays';
}
export function changeKind(draft, kind, now = new Date()) {
  const times = draft.times ?? weekdayTimes[draft.source], first = {
    weekdays: { times }, daily: { times, daily: true }, days: { times, days: [now.getDay()] }, every: { every: 60, times: undefined },
    weeks: { times, everyDays: 14, from: dateText(now) }, month: { times, monthDays: [1] },
  }[kind];
  return { ...Object.fromEntries(owned.map(name => [name, undefined])), ...first };
}
export const toggleDay = (days, day) => days.includes(day) ? days.length > 1 ? days.filter(item => item !== day) : days : [...days, day].sort((a, b) => a - b);

export const monthText = days => days.map(day => day === -1 ? 'last' : day).join(', ');
export function monthDaysFrom(text) {
  const days = text.split(',').map(part => part.trim().toLowerCase()).filter(Boolean).map(part => part === 'last' ? -1 : Number(part));
  return days.length && days.every(day => Number.isInteger(day) && day >= -28 && day <= 31 && day) ? days : null;
}
export const scheduleOf = draft => Object.fromEntries([...owned, 'until'].filter(name => draft[name] !== undefined && draft[name] !== '' && draft[name] !== false).map(name => [name, draft[name]]));
