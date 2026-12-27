import { activityAt } from '../../src/board-state.mjs';
import { looseId } from '../../src/chat-projects.mjs';
import { textMatches } from './list-view.mjs';
import { startOfDay } from './when.mjs';

const dayMs = 86_400_000, quietDays = 30, alwaysShown = 5, stillDays = 90, worthTidying = 10;
export const lastUse = chat => activityAt(chat.entry);

function periodOf(at, now) {
  const days = Math.round((startOfDay(now) - startOfDay(new Date(at))) / dayMs);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Last 7 days';
  if (days < 30) return 'Last 30 days';
  return new Date(at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
export function byPeriod(chats, now = new Date()) {
  const groups = Map.groupBy(chats.toSorted((a, b) => lastUse(b) - lastUse(a)), chat => periodOf(lastUse(chat), now));
  return [...groups].map(([name, items]) => ({ name, chats: items }));
}
// The first so many chats, with the full size of each period they are in.
export function firstPeriods(periods, limit) {
  let left = limit;
  return periods.flatMap(({ name, chats }) => { const shown = chats.slice(0, Math.max(0, left)); left -= shown.length; return shown.length ? [{ name, chats: shown, count: chats.length }] : []; });
}

const wantsRoom = ({ chats }) => chats.some(chat => chat.needs || chat.working || chat.fresh);
// Projects nobody used for a month step aside, but never so many that the list looks empty.
export function withQuiet(projects, now = Date.now()) {
  const recent = new Set(projects.toSorted((a, b) => (b.lastAt ?? Infinity) - (a.lastAt ?? Infinity) || 0).slice(0, alwaysShown));
  const quiet = projects.filter(project => project.lastAt && now - project.lastAt > quietDays * dayMs && !recent.has(project) && !wantsRoom(project));
  return { shown: projects.filter(project => !quiet.includes(project)), quiet };
}
export const markOf = chats => ['needs', 'working', 'fresh'].find(kind => chats.some(chat => chat[kind]));

export function findChats(rows, { query = '', project = '', device = '', archived = false, only } = {}, namesOf = () => []) {
  const text = query.trim().toLowerCase();
  return rows.filter(row => (!only || only.has(row.key)) && (!project || row.home === project) && (!device || (row.device ?? '') === device) && (!archived || row.settled) && (!text || textMatches([row.title, ...row.repositories, ...namesOf(row)], text)));
}

const nothingLeft = (row, now) => !row.settled && !row.needs && !row.working && !row.fresh && !row.pinned && !row.sent && !row.parkedUntil && !['paused', 'awaiting', 'todo'].includes(row.entry.state) && now - lastUse(row) > stillDays * dayMs;
const sameSet = (a, b) => a.length > 0 && a.length === b.length && a.every(id => b.includes(id));

// Two projects made for exactly the same repositories. The smaller one joins the larger.
function twins(projects) {
  const own = projects.filter(project => !project.automatic && !project.ticket), size = ({ chats, done }) => chats.length + done.length;
  for (const [index, one] of own.entries()) {
    const other = own.slice(index + 1).find(item => sameSet(one.projectIds, item.projectIds));
    if (other) { const [into, from] = size(one) >= size(other) ? [one, other] : [other, one]; return { kind: 'join', into, from, chats: [...from.chats, ...from.done] }; }
  }
  return null;
}
export function tidyUps({ rows, projects }, now = Date.now()) {
  const still = rows.filter(row => nothingLeft(row, now));
  return [still.length >= worthTidying && { kind: 'archive', chats: still }, twins(projects)].filter(Boolean);
}
export const homeName = (chat, projects) => chat.home === looseId ? '' : projects.find(project => project.id === chat.home)?.name ?? '';
