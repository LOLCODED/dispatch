import { activityAt, isBack, isLanding } from './board-state.mjs';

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

// A push is a step in a chat the owner is still in, so the chat stays listed until they settle it.
const pushedOnly = ({ state, latest, item }) => state === 'completed' && latest.landed?.pushed && !latest.worktreeRemovedAt && item.done?.runId !== latest.id;
export const isSettled = entry => !pushedOnly(entry) && ['completed', 'archived'].includes(entry.state) && entry.item.reopened?.runId !== entry.latest.id;
export const needsYou = entry => entry.state === 'decision';
export const isWorking = entry => ['active', 'queued', 'reviewing'].includes(entry.state);
export const isFresh = (entry, seenFrom) => !needsYou(entry) && !isWorking(entry) && Boolean(seenFrom) && entry.item.seenRunId !== entry.latest.id && Date.parse(entry.latest.finishedAt) > Date.parse(seenFrom);

// Where the owner put them, then by last use. A project without a chat is new, so it goes before those.
function inOrder(sections, order) {
  const rank = new Map(order.map((id, index) => [id, index])), of = section => rank.get(section.id) ?? Infinity, used = section => section.lastAt ?? Infinity;
  return sections.toSorted((a, b) => of(a) - of(b) || used(b) - used(a) || 0);
}

const names = (ids, projects) => ids.map(id => projects.find(project => project.id === id)?.name).filter(Boolean);

function chatRow(entry, context) {
  const repositories = names(chatRepositories(entry, context.homeProjectId), context.projects);
  return {
    key: entry.key, runId: entry.latest.id, href: `/chat/${entry.latest.id}`, title: entry.item.title ?? entry.title, repositories, home: chatHome(entry, context), pinned: Boolean(entry.item.pinned),
    needs: needsYou(entry), working: isWorking(entry), fresh: isFresh(entry, context.seenFrom), settled: isSettled(entry), parkedUntil: entry.latest.parked?.state === 'waiting' ? entry.latest.parked.after ? 'work' : entry.latest.parked.at : null, back: isBack(entry.latest), entry,
  };
}

function repositorySections(rows, { projects, groups }) {
  const grouped = new Set(groups.flatMap(group => group.projectIds));
  return projects.filter(project => rows.some(row => row.home === repositoryGroupId(project.id)))
    .map(project => ({ id: repositoryGroupId(project.id), name: project.name, projectIds: [project.id], repositories: [], automatic: true, grouped: grouped.has(project.id) }));
}

const latestIn = chain => [...chain].reverse().flatMap(run => [run.id, run.sharedFrom]).filter(Boolean);

export function sharedHome(project, groups) {
  if (!project) return looseId;
  const same = groups.find(group => group.id === project.id) ?? groups.find(group => project.ticket ? group.ticket === project.ticket : group.name.toLowerCase() === project.name.toLowerCase());
  return same?.id ?? `shared:${project.name}`;
}

// Without a project, a chat about one repository is listed under that repository, as on the device that has it.
function homeElsewhere({ project, filed, repositories }, { groups, projects }) {
  if (project || filed || repositories.length !== 1) return sharedHome(project ?? null, groups);
  const [name] = repositories, here = projects.find(item => item.name === name), owners = here ? groups.filter(group => covers(group, [here.id])) : [];
  if (owners.length) return owners.length === 1 ? owners[0].id : looseId;
  return here ? repositoryGroupId(here.id) : `shared:${name}`;
}

function remoteRow(thread, context) {
  const { id, title, repositories, pinned, settled, latest } = thread, mark = context.marks?.[latest.id];
  return {
    key: `shared-${id}`, shared: id, href: `/shared/${id}`, runId: latest.id, title, repositories, home: homeElsewhere(thread, context), pinned, settled, device: latest.deviceName, atHome: latest.device === 'server',
    needs: !settled && mark === 'needs', working: false, fresh: !settled && mark === 'fresh', entry: { chain: thread.turnIds.map(turn => ({ id: turn })), item: {}, latest: { id: latest.id, finishedAt: latest.finishedAt } },
  };
}

const isOver = progress => ['done', 'failed'].includes(progress?.phase);
export const asksHere = ({ state, progress }) => state === 'failed' || progress?.phase === 'blocked' || Boolean(progress?.run?.question);

export const sentWork = (chats = []) => ({ asking: chats.filter(asksHere), working: chats.filter(chat => !asksHere(chat) && !isOver(chat.progress)) });

// A chat on its way to a server, or running there, before its first turn is back.
function sentRow(chat, context) {
  const { id, title, repository, device, createdAt } = chat, needs = asksHere(chat), repositories = [repository].filter(Boolean);
  return {
    key: `device-${id}`, sent: true, href: `/shared/${chat.chat ?? id}`, runId: id, title, repositories, home: homeElsewhere({ project: chat.project, repositories }, context), pinned: false, settled: false, device, atHome: Boolean(chat.origin) && chat.origin === context.home,
    needs, working: !needs && !isOver(chat.progress), fresh: false, entry: { chain: [{ id: chat.chat ?? id }, { id }], item: {}, latest: { id, finishedAt: new Date(createdAt).toISOString() } },
  };
}

function withSent(rows, context) {
  const chats = context.sent ?? [], find = row => chats.findLast(chat => row.entry.chain.some(run => run.id === chat.chat) || chat.chat && chat.chat === row.shared), taken = new Set();
  const marked = rows.map(row => {
    const chat = find(row);
    if (!chat) return row;
    taken.add(chat.id);
    const { needs, working, href, atHome } = sentRow(chat, context);
    return { ...row, needs, working, fresh: false, href, device: chat.device, atHome, settled: false };
  });
  return [...marked, ...chats.filter(chat => !taken.has(chat.id)).map(chat => sentRow(chat, context))];
}

const withChoices = (row, thread, { groups }) => ({
  ...row, pinned: thread.pinned, settled: thread.decided ? thread.settled : row.settled, ...(thread.named && { title: thread.title }), ...(thread.filed && { home: sharedHome(thread.project, groups) }),
});

// One row per chat: this device's own while its reply is the latest, otherwise the turn that ran elsewhere.
function mergeShared(rows, threads, context) {
  if (!threads?.length) return rows;
  const byTurn = new Map(threads.flatMap(thread => thread.turnIds.map(id => [id, thread]))), shown = new Map(), separate = [];
  for (const row of rows) {
    const thread = latestIn(row.entry.chain).map(id => byTurn.get(id)).find(Boolean), rival = thread && shown.get(thread.id);
    if (!thread) separate.push(row);
    else if (!rival || row.working || !rival.working && activityAt(row.entry) > activityAt(rival.entry)) shown.set(thread.id, row);
  }
  return [...separate, ...threads.map(thread => {
    const row = shown.get(thread.id);
    return row && (row.working || row.entry.chain.some(run => run.id === thread.latest.id)) ? withChoices(row, thread, context) : remoteRow(thread, context);
  })];
}

function sharedSections(rows) {
  const names = [...new Set(rows.filter(row => row.home.startsWith('shared:')).map(row => row.home.slice(7)))];
  return names.map(name => ({ id: `shared:${name}`, name, repositories: [], automatic: true, elsewhere: true }));
}

// A workflow that runs often would bury the owner's own chats. Its latest news stays listed; the rest is in its history.
function withoutQuietChecks(entries) {
  const news = new Map();
  for (const { latest } of entries) if (latest.workflow?.news && (news.get(latest.workflow.key)?.createdAt ?? '') < latest.createdAt) news.set(latest.workflow.key, latest);
  return entries.filter(({ chain, latest, item, ...entry }) => !latest.workflow || chain.length > 1 || item.pinned || needsYou(entry) || news.get(latest.workflow.key) === latest);
}

// The sidebar: pinned chats, projects in the order you put them, then chats that belong to none. A project stays when its
// last chat is settled, and settled chats wait folded inside it.
export function chatSections(entries, context) {
  const rows = withSent(mergeShared(withoutQuietChecks(entries.filter(entry => entry.latest && !isLanding(entry))).map(entry => chatRow(entry, context)), context.threads, context), context)
    .sort((a, b) => Boolean(b.back) - Boolean(a.back) || activityAt(b.entry) - activityAt(a.entry));
  const listed = rows.filter(row => !row.settled), pinned = listed.filter(row => row.pinned), rest = listed.filter(row => !row.pinned), done = rows.filter(row => row.settled), filed = [...rest, ...done];
  const saved = context.groups.map(group => ({ ...group, repositories: names(group.projectIds, context.projects), automatic: false }));
  const lastAt = new Map();
  for (const row of rows) lastAt.set(row.home, Math.max(lastAt.get(row.home) ?? 0, activityAt(row.entry)));
  const chatsOf = Map.groupBy(rest, row => row.home), doneOf = Map.groupBy(done, row => row.home);
  const sections = inOrder([...saved, ...repositorySections(filed, context), ...sharedSections(filed)].map(section => ({ ...section, lastAt: lastAt.get(section.id) })), context.order ?? []);
  return {
    rows, pinned, needs: listed.filter(row => row.needs).length,
    projects: sections.map(section => ({ ...section, chats: chatsOf.get(section.id) ?? [], done: doneOf.get(section.id) ?? [] })),
    loose: chatsOf.get(looseId) ?? [], looseDone: doneOf.get(looseId) ?? [],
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

// Two refusals in a row mean this profile does not work that way, so that kind of suggestion stops.
const refusalsToStop = 2;
export function groupingAfter({ grouping, refusals }, kind, accepted) {
  const count = accepted ? 0 : (refusals[kind] ?? 0) + 1, stopped = grouping[kind] === 'ask' && count >= refusalsToStop;
  return { stopped, refusals: { ...refusals, [kind]: stopped ? 0 : count } };
}

// One suggestion per chat, ticket first. Declining it is remembered, and a chat you filed yourself never prompts.
export function groupOffer(rows, runId, context) {
  const row = rows.find(item => item.entry.chain.some(run => run.id === runId));
  if (!row || row.settled || row.entry.item.home || context.groups.length >= 40) return null;
  const offer = [ticketOffer(row, rows, context), repositoryOffer(row, rows, context)].find(item => item && context.grouping?.[item.kind] !== 'never');
  return offer && !(context.dismissed ?? []).includes(offer.key) ? offer : null;
}
