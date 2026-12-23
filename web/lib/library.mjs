const recent = 8, found = 12, urgent = 4;
const matches = ({ name, remote }, words) => words.every(word => `${name} ${remote ?? ''}`.toLowerCase().includes(word));

export const needOf = item => item.job?.state === 'failed' ? { kind: 'failed', problem: item.job.problem, to: item.job.to } : item.job ? null : item.needs;

export const isHere = item => Boolean(item.project || item.here);

// What fits on one screen: a few that need their owner, then the latest ones. Everything else is a search away.
export function libraryView(items, { query = '', filter = 'recent' } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), all = items.filter(item => matches(item, words) && (filter !== 'plugins' || item.kind === 'plugin')), pool = filter === 'here' ? all.filter(isHere) : all;
  const waiting = filter === 'here' ? [] : all.filter(needOf), needs = filter === 'needs' ? waiting : waiting.slice(0, urgent);
  if (filter === 'needs') return { needs, rows: [], more: 0 };
  const rest = pool.filter(item => !needs.includes(item)), rows = rest.slice(0, words.length || ['here', 'plugins'].includes(filter) ? found : recent);
  return { needs, rows, more: rest.length - rows.length };
}

// A Git address as people copy it: from the clone button, or straight from the browser.
export function addressIn(text) {
  const value = text.trim();
  if (/^(https|ssh):\/\/[^/\s]+\/[^\s]+$/i.test(value) || /^[^@/\s]+@[^:/\s]+:[^\s]+$/.test(value)) return value;
  return /^[\w-]+(\.[\w-]+)+\/[^/\s]+\/[^\s]+$/.test(value) ? `https://${value}` : null;
}
const offeredRows = 8;
export function offeredView({ items }, known, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), all = items.filter(item => words.every(word => item.remote.includes(word))), fresh = all.filter(item => !known.has(item.remote));
  const rows = [...fresh, ...(words.length ? all.filter(item => known.has(item.remote)) : [])];
  return { rows: rows.slice(0, offeredRows).map(item => ({ ...item, added: known.has(item.remote) })), more: Math.max(0, rows.length - offeredRows) };
}
export const addressOf = ({ place: { host, path, ssh } }) => `${ssh ? 'ssh://git@' : 'https://'}${host}/${path}`;

const count = (total, one) => `${total} ${one}${total === 1 ? '' : 's'}`;
export function needText(need, home) {
  if (need.kind === 'update') return { text: 'New version', action: 'Update' };
  if (need.kind === 'broken') return { text: 'Does not start', action: 'Look' };
  if (need.kind === 'push') return { text: `${count(need.count, 'change')} to push`, action: 'Push' };
  if (need.kind === 'home') return { text: 'Only on this computer', action: `Put on ${home.name}` };
  if (need.kind === 'commands') return { text: `${count(need.lines.length, 'command')} to allow`, action: 'Look' };
  return { text: 'Could not be copied', action: 'Try again' };
}
