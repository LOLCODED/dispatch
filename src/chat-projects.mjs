import { activityAt, isLanding } from './board-state.mjs';

export const looseId = 'chats';
export const repositoryGroupId = projectId => `repo:${projectId}`;
export const validHome = value => typeof value === 'string' && /^(?:chats|(?:repo:)?[a-f0-9-]{1,64})$/.test(value);

const unique = values => [...new Set(values.filter(Boolean))];
const covers = (group, repositories) => repositories.every(id => group.projectIds.includes(id));

// Only a repository the chat was pointed at or changed counts; one it merely read does not.
export function chatRepositories(entry, homeProjectId) {
  return unique(entry.chain.flatMap(run => [run.projectId, ...(run.repositories ?? []).map(item => item.projectId)])).filter(id => id !== homeProjectId);
}

export const chatTicket = entry => entry.chain.find(run => run.ticketLabel)?.ticketLabel ?? null;
const ticketTitle = entries => entries.flatMap(entry => entry.chain).find(run => run.ticketTitle)?.ticketTitle ?? null;

function startedIn(entry, groups) {
  const id = entry.chain[0].workspaceId;
  return groups.find(group => group.id === id) ?? null;
}

// A manual move is final. Otherwise a ticket is more specific than the project a chat was started in, and that beats its repositories.
export function chatHome(entry, { groups, homeProjectId, projects }) {
  const filed = entry.item.home, known = id => projects.some(project => project.id === id);
  if (filed === looseId || groups.some(group => group.id === filed) || filed?.startsWith('repo:') && known(filed.slice(5))) return filed;
  const started = startedIn(entry, groups), ticket = chatTicket(entry);
  if (started?.ticket) return started.id;
  const ticketed = ticket && groups.find(group => group.ticket === ticket);
  if (ticketed) return ticketed.id;
  if (started) return started.id;
  const repositories = chatRepositories(entry, homeProjectId).filter(known);
  if (!repositories.length) return looseId;
  const owners = groups.filter(group => covers(group, repositories));
  if (owners.length === 1) return owners[0].id;
  return !owners.length && repositories.length === 1 ? repositoryGroupId(repositories[0]) : looseId;
}

export const isSettled = entry => ['completed', 'archived'].includes(entry.state) && entry.item.reopened?.runId !== entry.latest.id;
export const needsYou = entry => entry.state === 'decision';
export const isWorking = entry => ['active', 'queued', 'reviewing'].includes(entry.state);
export const isFresh = (entry, seenFrom) => !needsYou(entry) && !isWorking(entry) && Boolean(seenFrom) && entry.item.seenRunId !== entry.latest.id && Date.parse(entry.latest.finishedAt) > Date.parse(seenFrom);

function inOrder(sections, order) {
  const rank = new Map(order.map((id, index) => [id, index]));
  return sections.map((section, index) => ({ section, index }))
    .sort((a, b) => (rank.get(a.section.id) ?? Infinity) - (rank.get(b.section.id) ?? Infinity) || a.index - b.index).map(({ section }) => section);
}

const names = (ids, projects) => ids.map(id => projects.find(project => project.id === id)?.name).filter(Boolean);

function chatRow(entry, context) {
  const repositories = names(chatRepositories(entry, context.homeProjectId), context.projects);
  return {
    key: entry.key, runId: entry.latest.id, title: entry.item.title ?? entry.title, repositories, home: chatHome(entry, context), pinned: Boolean(entry.item.pinned),
    needs: needsYou(entry), working: isWorking(entry), fresh: isFresh(entry, context.seenFrom), settled: isSettled(entry), entry,
  };
}

function repositorySections(rows, { projects, groups }) {
  const grouped = new Set(groups.flatMap(group => group.projectIds));
  return projects.filter(project => rows.some(row => row.home === repositoryGroupId(project.id)))
    .map(project => ({ id: repositoryGroupId(project.id), name: project.name, projectIds: [project.id], repositories: [], automatic: true, grouped: grouped.has(project.id) }));
}

// The sidebar: pinned chats, projects in the order you put them, then chats that belong to none.
export function chatSections(entries, context) {
  const rows = entries.filter(entry => entry.latest && !isLanding(entry)).map(entry => chatRow(entry, context))
    .sort((a, b) => activityAt(b.entry) - activityAt(a.entry));
  const listed = rows.filter(row => !row.settled), pinned = listed.filter(row => row.pinned), rest = listed.filter(row => !row.pinned);
  const saved = context.groups.map(group => ({ ...group, repositories: names(group.projectIds, context.projects), automatic: false }));
  const sections = inOrder([...saved, ...repositorySections(rest, context)], context.order ?? []);
  return {
    rows, pinned, needs: listed.filter(row => row.needs).length,
    projects: sections.map(section => ({ ...section, chats: rest.filter(row => row.home === section.id) })),
    loose: rest.filter(row => row.home === looseId),
  };
}

const offerKey = (kind, values) => `${kind}:${[...values].sort().join(',')}`;

function ticketOffer(row, rows, { groups }) {
  const ticket = chatTicket(row.entry);
  if (!ticket || groups.some(group => group.ticket === ticket) || startedIn(row.entry, groups)?.ticket) return null;
  const chats = rows.filter(other => !other.settled && !other.entry.item.home && chatTicket(other.entry) === ticket);
  if (chats.length < 2) return null;
  const title = ticketTitle(chats.map(chat => chat.entry));
  return { kind: 'ticket', key: offerKey('ticket', [ticket]), ticket, title, name: ticket, projectIds: [], chats: chats.length };
}

function repositoryOffer(row, rows, context) {
  const ids = chatRepositories(row.entry, context.homeProjectId).filter(id => context.projects.some(project => project.id === id));
  if (row.home !== looseId || ids.length < 2 || context.groups.some(group => covers(group, ids))) return null;
  const others = rows.filter(other => other.key !== row.key && !other.settled && ids.some(id => other.home === repositoryGroupId(id)) && !other.entry.item.home);
  return { kind: 'repositories', key: offerKey('repositories', ids), repositories: names(ids, context.projects), name: names(ids, context.projects).join(' + ').slice(0, 60), projectIds: ids, chats: others.length };
}

// One suggestion per ticket or set of repositories. Declining it is remembered, and a chat you filed yourself never prompts.
export function groupOffer(rows, runId, context) {
  const row = rows.find(item => item.entry.chain.some(run => run.id === runId));
  if (!row || row.settled || row.entry.item.home || context.groups.length >= 40) return null;
  const offers = [ticketOffer(row, rows, context), repositoryOffer(row, rows, context)].filter(Boolean);
  return offers.find(offer => !(context.dismissed ?? []).includes(offer.key)) ?? null;
}
