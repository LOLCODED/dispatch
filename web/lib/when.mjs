const dayMs = 86_400_000;
export const commonTimes = [540, 720, 900, 1200];

export const minutesOf = date => date.getHours() * 60 + date.getMinutes();
export const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime();
export const atMinutes = (day, minutes) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);

export function clockText(minutes) {
  const hour = Math.floor(minutes / 60), rest = minutes % 60;
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function dayText(date, now = new Date()) {
  const days = Math.round((startOfDay(date) - startOfDay(now)) / dayMs);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return date.toLocaleDateString('en-US', { weekday: 'long' });
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() && Math.abs(days) > 180 && { year: 'numeric' }) });
}

const spans = [['y', 525_600], ['mo', 43_200], ['w', 10_080], ['d', 1440], ['h', 60], ['m', 1]];
// "5m", "3d" or "2y": how long ago, where there is no room for more.
export function ageText(at, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000), [unit, length] = spans.find(([, span]) => minutes >= span) ?? [];
  return unit ? `${Math.floor(minutes / length)}${unit}` : 'now';
}

export const whenText = (date, now) => `${dayText(date, now)}, ${clockText(minutesOf(date))}`;

export function monthDays(view) {
  const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  return Array.from({ length: count }, (_, index) => new Date(view.getFullYear(), view.getMonth(), index + 1));
}

function hourAndMinutes(digits) {
  if (digits.length <= 2 && Number(digits) <= 12) return [Number(digits), null];
  return digits.length > 2 ? [Number(digits.slice(0, -2)), Number(digits.slice(-2))] : [NaN, null];
}

// "7" offers both halves of the day, "113" and "1:13" mean the same, and "19:30" still works for who types it.
export function timesFor(typed, chosen) {
  const text = typed.trim().toLowerCase();
  if (!text) return [...new Set([...commonTimes, chosen])].sort((a, b) => a - b);
  const parts = text.match(/^(\d{1,2}):(\d{2})\s*([ap])?m?$/) ?? text.match(/^(\d{1,4})():?\s*([ap])?m?$/);
  if (!parts) return [];
  const [hour, minutes] = parts[2] ? [Number(parts[1]), Number(parts[2])] : hourAndMinutes(parts[1]);
  if (minutes > 59 || !(hour >= 0 && hour <= 23)) return [];
  if (hour > 12 || hour === 0) return parts[3] || minutes === null ? [] : [hour * 60 + minutes];
  const halves = parts[3] ? [parts[3] === 'p' ? 720 : 0] : hour >= 7 && hour < 12 ? [0, 720] : [720, 0];
  return (minutes === null ? [0, 30] : [minutes]).flatMap(minute => halves.map(half => hour % 12 * 60 + minute + half));
}
