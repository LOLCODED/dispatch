import { conversationTree, latestRun, rootOf } from './conversations.mjs';
import { openNetworkAsk } from './network-ask.mjs';
import { openRemaining, openYours } from './remaining.mjs';

export const activeStatuses = new Set(['queued', 'preparing', 'implementing', 'validating', 'reviewing', 'repairing', 'publishing', 'landing']);
const decisionStatuses = new Set(['blocked', 'budget_exceeded', 'failed', 'interrupted']);
// A parked chat whose moment came, or passed, waits for its owner again.
export const returned = new Set(['due', 'missed', 'stuck']);
export const isBack = latest => returned.has(latest?.parked?.state);
export const groupOrder = ['decision', 'active', 'reviewing', 'queued', 'review', 'awaiting', 'todo', 'completed'];

export const conversationKey = root => root.taskId ?? root.id;
export const hasPendingRequest = run => Boolean(run.pendingRequest ?? run.interactions?.some(interaction => interaction.status === 'pending'));

// What a pushed pull request needs next. Conflicts block a merge outright, a change request only counts when it came after the latest push, and CI only for the pushed head.
export function pullRequestState(run) {
  const delivery = run?.delivery, pr = delivery?.pr;
  if (!pr || !delivery.pushedAt) return null;
  if (pr.state === 'MERGED') return 'merged';
  if (pr.state === 'CLOSED') return 'closed';
  if (pr.state !== 'OPEN') return null;
  if (pr.mergeable === 'CONFLICTING') return 'conflicts';
  if (pr.reviewDecision === 'CHANGES_REQUESTED' && Date.parse(pr.changesRequestedAt) > Date.parse(delivery.pushedAt)) return 'changes';
  if (delivery.ci?.state === 'failure' && delivery.ci.sha === delivery.headSha) return 'ci';
  return 'open';
}

// Pause and done belong to the run they were set on, so any later turn clears them without cleanup. A removed worktree or a merged pull request means the work was taken or dropped, so it counts as done.
export function taskState({ latest, item = {} }) {
  if (!latest) return item.archivedAt ? 'archived' : 'todo';
  if (activeStatuses.has(latest.status)) return hasPendingRequest(latest) ? 'decision' : latest.status === 'queued' ? 'queued' : 'active';
  if (latest.handingOff) return 'reviewing';
  if (isBack(latest)) return 'decision';
  if (item.archivedAt) return 'archived';
  if (item.pause?.runId === latest.id) return 'paused';
  const pullRequest = pullRequestState(latest);
  if (item.done?.runId === latest.id || latest.worktreeRemovedAt || latest.landed || pullRequest === 'merged') return 'completed';
  if (decisionStatuses.has(latest.status) || latest.pushProblem || openRemaining(latest) || openYours(latest) || openNetworkAsk(latest) || pullRequest && pullRequest !== 'open') return 'decision';
  return pullRequest === 'open' && latest.delivery.submittedAt ? 'awaiting' : 'review';
}

// Only work no agent has touched can be rewritten; continued or started runs take a follow-up instead.
export function editTarget({ key, state, latest, turns }) {
  if (state === 'todo') return { kind: 'tasks', id: key };
  if (latest?.status === 'queued' && turns === 1 && !latest.previousRunId && !latest.resumable) return { kind: 'runs', id: latest.id };
  return null;
}

export const groupOf = state => state === 'paused' ? 'decision' : state;

export function folderScope(folders, id) {
  const scope = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const folder of folders) if (scope.has(folder.parentId) && !scope.has(folder.id)) { scope.add(folder.id); grew = true; }
  }
  return scope;
}

export function folderDepth(folders, id) {
  const seen = new Set();
  let depth = 0, current = folders.find(folder => folder.id === id);
  while (current && !seen.has(current.id)) { seen.add(current.id); depth++; current = folders.find(folder => folder.id === current.parentId); }
  return depth;
}

export const isLanding = entry => entry.latest?.kind === 'landing';
export const activityAt = entry => Date.parse(entry.latest?.finishedAt ?? entry.latest?.createdAt) || 0;
export const resolvesConflicts = run => Boolean(run?.resolvesConflicts) && activeStatuses.has(run.status) && run.status !== 'queued';

const runningLanding = run => run.kind === 'landing' && activeStatuses.has(run.status);

// Each task an unfinished landing holds, keyed by conversation, so the task row carries the landing instead of a second row.
function landingsByTask(runs, byId) {
  const held = new Map();
  for (const landing of runs.filter(runningLanding)) for (const id of landing.landedRunIds ?? []) if (byId.has(id)) held.set(conversationKey(rootOf(byId.get(id), byId)), landing);
  return held;
}

// A landing is plumbing, not a task: its tasks show it while it runs, it shows itself only when it needs you, and its landed tasks carry the record afterwards.
const hiddenLanding = (entry, byId) => isLanding(entry) && (entry.latest.pushes || ['review', 'completed', 'archived'].includes(entry.state) || runningLanding(entry.latest) && (entry.latest.landedRunIds ?? []).some(id => byId.has(id)));

function startedEntry(chain, runs, items, landing) {
  const key = conversationKey(chain[0]), latest = latestRun(runs, chain[0]), item = items[key] ?? {}, state = taskState({ latest, item });
  return { key, title: latest.summary || chain[0].title, request: chain[0].request ?? null, createdAt: chain[0].createdAt, startedAt: chain.find(run => run.startedAt)?.startedAt ?? null, latest, turns: chain.length, chain, item, landing: landing ?? null, state };
}

export function boardEntries({ runs = [], tasks = [], board = {} }) { return entries({ runs, tasks, items: board.items ?? {} }); }

function entries({ runs, tasks, items }) {
  const byId = new Map(runs.map(run => [run.id, run])), landings = landingsByTask(runs, byId);
  const started = conversationTree(runs).map(chain => startedEntry(chain, runs, items, landings.get(conversationKey(chain[0])))).filter(entry => !hiddenLanding(entry, byId));
  const saved = tasks.filter(task => !task.runId).map(task => {
    const item = items[task.id] ?? {};
    return { key: task.id, kind: task.kind, title: task.title, request: task.request ?? null, sourceRunId: task.sourceRunId ?? null, images: task.images?.length ?? 0, createdAt: task.createdAt, latest: null, turns: 0, item, state: taskState({ latest: null, item }) };
  });
  return [...saved, ...started];
}

export function runEntry({ runs = [], tasks = [], board = {} }, runId) {
  const byId = new Map(runs.map(run => [run.id, run])), run = byId.get(runId);
  if (!run) return null;
  const key = conversationKey(rootOf(run, byId));
  return entries({ runs, tasks, items: board.items ?? {} }).find(entry => entry.latest && entry.key === key) ?? null;
}

// A landing is never filed itself, so it shows in every folder holding a task it lands.
function entryFolderIds(entry, items, byId) {
  if (!isLanding(entry)) return [entry.item.folderId];
  const landed = (entry.latest.landedRunIds ?? []).map(id => byId.get(id)).filter(Boolean);
  return [entry.item.folderId, ...landed.map(run => items[conversationKey(rootOf(run, byId))]?.folderId)];
}

export function boardView({ runs = [], tasks = [], board = {}, folderId = null }) {
  const folders = board.folders ?? [], items = board.items ?? {}, scope = folderId && folderScope(folders, folderId), byId = new Map(runs.map(run => [run.id, run]));
  const view = { decision: [], active: [], reviewing: [], queued: [], review: [], awaiting: [], todo: [], completed: [], archived: [] };
  for (const entry of entries({ runs, tasks, items })) {
    if (scope && !entryFolderIds(entry, items, byId).some(id => scope.has(id))) continue;
    view[groupOf(entry.state)].push(entry);
  }
  for (const group of ['decision', 'active', 'reviewing', 'queued', 'review', 'awaiting', 'completed', 'archived']) view[group].sort((a, b) => activityAt(b) - activityAt(a));
  return view;
}

export function folderTree(folders, parentId = null, depth = 0, seen = new Set()) {
  return folders.filter(folder => folder.parentId === parentId && !seen.has(folder.id)).sort((a, b) => a.name.localeCompare(b.name)).flatMap(folder => {
    seen.add(folder.id);
    return [{ folder, depth }, ...folderTree(folders, folder.id, depth + 1, seen)];
  });
}
