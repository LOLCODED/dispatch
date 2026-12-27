// When a workflow runs. Shared by the scheduler, the editor and the tool an agent uses, so all three mean the same.
export const weekdayTimes = { tickets: ['09:00', '12:30', '16:00'], alerts: ['08:30'], briefing: ['08:30'], check: ['09:00'] };
export const scheduleFields = ['times', 'daily', 'days', 'monthDays', 'every', 'between', 'everyDays', 'from', 'until', 'zone', 'trigger'];
export const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const workdays = [1, 2, 3, 4, 5], dayMinutes = 1440, dayMs = 86_400_000, lateHours = 12, aheadDays = 800;

const pad = value => String(value).padStart(2, '0');
const clockText = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const dateText = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const minuteText = date => `${dateText(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
export const dateFrom = text => { const [year, month, day] = text.split('-').map(Number); return new Date(year, month - 1, day); };
const dayNumber = date => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMs);
const addDays = (date, count) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);

// A 31st falls on the last day of a shorter month, and -1 counts from the end.
function onMonthDay(date, monthDays) {
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate(), day = date.getDate();
  return monthDays.some(wanted => wanted < 0 ? day === last + 1 + wanted : day === Math.min(wanted, last));
}
export function daysOf({ days, daily, every, everyDays, monthDays }) {
  if (days) return days;
  return daily || every || everyDays || monthDays ? null : workdays;
}
function runsOnDay(w, date) {
  const day = dateText(date), days = daysOf(w);
  if (w.from && day < w.from || w.until && day > w.until) return false;
  if (w.everyDays && (dayNumber(date) - dayNumber(dateFrom(w.from))) % w.everyDays) return false;
  return (!w.monthDays || onMonthDay(date, w.monthDays)) && (!days || days.includes(date.getDay()));
}
export function timesOf(w) {
  if (!w.every) return [...w.times ?? weekdayTimes[w.source]].sort();
  const [first, last] = w.between ? w.between.map(minutesOf) : [0, dayMinutes - 1], times = [];
  for (let at = first; at <= last; at += w.every) times.push(clockText(at));
  return times;
}
const latestOn = (w, date, upTo) => runsOnDay(w, date) ? timesOf(w).findLast(time => time <= upTo) : undefined;

// The latest moment it should have run, also last night's when the computer slept through it.
export function lastDue(w, clock) {
  const today = latestOn(w, clock, clockText(clock.getHours() * 60 + clock.getMinutes()));
  if (today) return `${dateText(clock)} ${today}`;
  const yesterday = addDays(clock, -1), late = clock.getHours() * 60 + clock.getMinutes() + dayMinutes - lateHours * 60;
  const time = late < dayMinutes && latestOn(w, yesterday, '23:59');
  return time && minutesOf(time) >= late ? `${dateText(yesterday)} ${time}` : null;
}
export const minutesLate = (due, clock) => Math.round((clock - new Date(due.replace(' ', 'T'))) / 60_000);

export function nextDue(w, clock) {
  if (w.source === 'reviews' || ['manual', 'webhook'].includes(w.trigger)) return null;
  const now = minuteText(clock), start = w.from && w.from > dateText(clock) ? dateFrom(w.from) : clock;
  for (let ahead = 0; ahead <= aheadDays; ahead++) {
    const day = addDays(start, ahead), date = dateText(day);
    if (w.until && date > w.until) return null;
    const time = runsOnDay(w, day) && timesOf(w).find(item => `${date} ${item}` > now);
    if (time) return `${date} ${time}`;
  }
  return null;
}
export const hasEnded = (w, clock) => Boolean(w.until) && dateText(clock) > w.until;
export const runsPerDay = w => w.source === 'reviews' || ['manual', 'webhook'].includes(w.trigger) ? 0 : timesOf(w).length;

export function validZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return typeof zone === 'string'; } catch { return false; }
}
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// A date whose local clock reads what the clock in that zone reads, so a schedule keeps its hours on a server elsewhere.
export function clockIn(zone, now) {
  if (!zone) return now;
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const part = Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  return new Date(part.year, part.month - 1, part.day, part.hour, part.minute);
}

const listed = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const same = (one, other) => one.length === other.length && one.every((item, index) => item === other[index]);
const suffix = day => day % 100 >= 11 && day % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th';
const monthDayText = day => day > 0 ? `${day}${suffix(day)}` : day === -1 ? 'last day' : `${-day}${suffix(-day)} to last day`;
const weekOf = monthDays => ['first', 'second', 'third', 'fourth'].find((_, week) => same(monthDays, [1, 2, 3, 4, 5, 6, 7].map(day => day + week * 7))) ?? (same(monthDays, [-7, -6, -5, -4, -3, -2, -1]) ? 'last' : null);

function dayText(w) {
  const days = daysOf(w), names = days && listed(days.map(day => dayNames[day]));
  if (w.monthDays) {
    const week = days && weekOf(w.monthDays);
    if (week) return `On the ${week} ${names} of the month`;
    return `Monthly on the ${listed(w.monthDays.map(monthDayText))}${days ? `, if it is a ${names}` : ''}`;
  }
  if (w.everyDays) return w.everyDays % 7 ? `Every ${w.everyDays} days` : `Every ${w.everyDays / 7 === 2 ? 'other' : `${w.everyDays / 7} weeks on`} ${dayNames[dateFrom(w.from).getDay()]}`;
  if (!days || days.length === 7) return 'Daily';
  if (same(days, workdays)) return 'Weekdays';
  return listed(days.map(day => `${dayNames[day]}s`));
}
function everyText(minutes) {
  if (minutes % 60) return `Every ${minutes} minutes`;
  return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
}
export function scheduleText(w) {
  const until = w.until ? ` until ${w.until}` : '', day = dayText(w);
  if (!w.every) return `${day} at ${listed(timesOf(w))}${until}`;
  return `${everyText(w.every)}${w.between ? `, ${w.between.join('–')}` : ''}${day === 'Daily' ? '' : `, ${day[0] === 'O' || day[0] === 'M' ? day[0].toLowerCase() + day.slice(1) : day}`}${until}`;
}
