import { activityAt, isLanding } from '../../src/board-state.mjs';

export const workGroups = ['needs', 'working', 'saved', 'done'];
const groups = { decision: 'needs', active: 'working', reviewing: 'working', queued: 'working', todo: 'saved', paused: 'saved', archived: 'archived' };
const rank = new Map([...workGroups, 'archived'].map((group, index) => [group, index]));

const timeOf = entry => activityAt(entry) || Date.parse(entry.createdAt) || 0;

// Saved work is named by its first line. The rest of its prompt says what it is about.
const promptRest = task => (task.request ?? task.input ?? '').split('\n').slice(1).map(line => line.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean).join(' · ');
const promptName = title => title.replace(/:\s*$/, '');

function localItem(entry, asking) {
  const run = entry.latest;
  return { key: entry.key, group: asking.has(entry.key) ? 'needs' : groups[entry.state] ?? 'done', title: run ? entry.title : promptName(entry.title), note: run ? run.excerpt : promptRest(entry), project: run?.project?.name ?? null, at: timeOf(entry), href: run ? `/chat/${run.id}` : null, entry };
}

function chatElsewhere(row) {
  return { key: row.key, group: row.needs ? 'needs' : row.working ? 'working' : 'done', title: row.title, project: row.repositories[0] ?? null, at: activityAt(row.entry), href: row.href, device: row.device, elsewhere: true };
}

const savedThere = ({ origin, name, tasks }) => tasks.map(task => ({ key: `${origin}/${task.id}`, group: 'saved', title: promptName(task.title), note: promptRest(task), project: null, at: Date.parse(task.createdAt) || 0, href: null, device: name, saved: { id: task.id, origin }, elsewhere: true }));

// Everything there is to do or look back at, wherever it runs. A chat that went on elsewhere shows once, where it is now.
export function workItems({ view, brief, rows = [], saved = [], scope = null, folder = null }) {
  const asking = new Set(brief.decisions.map(entry => entry.key)), here = new Set(rows.filter(row => !row.device).map(row => row.key));
  const local = Object.values(view).flat().filter(entry => !entry.latest || isLanding(entry) || !rows.length || here.has(entry.key)).map(entry => localItem(entry, asking));
  const away = folder ? [] : [...rows.filter(row => row.device && (!scope || row.home === scope)).map(chatElsewhere), ...(scope ? [] : saved.flatMap(savedThere))];
  return [...local, ...away];
}

export const inWorkOrder = items => [...items].sort((a, b) => rank.get(a.group) - rank.get(b.group) || b.at - a.at);
export const countWork = items => Object.fromEntries([...workGroups, 'archived'].map(group => [group, items.filter(item => item.group === group).length]));
