import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { root } from './app-assets.mjs';

export const clockTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function stageSchedules(rows) {
  if (rows.some((row) => row.enabled)) throw new Error('Pause the original schedules before staging replacements.');
  const result = { tickets: [], alerts: [], catchup: { daily: [], weekdays: [] }, reviews: 0, webhooks: 0, unmapped: 0 };
  for (const { title, type, time, days } of rows) {
    if (/review responder|github pr|pr bot/i.test(title) && ['fixed_time', 'webhook'].includes(type)) {
      result.reviews++;
      if (type === 'webhook') result.webhooks++;
      else if (clockTime(time) && (days == null || days === '[1,2,3,4,5]'))
        result.catchup[days ? 'weekdays' : 'daily'].push(time);
      continue;
    }
    const source = /ticket agent/i.test(title) ? 'tickets' : /service status/i.test(title) ? 'alerts' : null;
    if (source && type === 'fixed_time' && days === '[1,2,3,4,5]' && clockTime(time)) {
      if (!result[source].includes(time)) result[source].push(time);
    } else result.unmapped++;
  }
  result.tickets.sort();
  result.alerts.sort();
  return result;
}
export function stagedSchedules(dataDir, checkout = root) {
  // The checkout import predates profiles and belongs to the original Mac store.
  if (dataDir !== join(homedir(), 'Library/Application Support/LOLCODED/Dispatch')) return null;
  const file = join(checkout, '.dispatch-private', 'schedules.json');
  if (!existsSync(file)) return null;
  try {
    const { tickets, alerts, catchup, reviews, webhooks, unmapped } = JSON.parse(readFileSync(file, 'utf8'));
    if (
      [tickets, alerts, catchup.daily, catchup.weekdays].every(
        (times) => Array.isArray(times) && times.length <= 12 && times.every(clockTime),
      ) &&
      [reviews, webhooks, unmapped].every(Number.isSafeInteger)
    )
      return { tickets, alerts, catchup, reviews, webhooks, unmapped };
  } catch {}
  return null;
}
