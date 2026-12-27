import { useMemo } from 'react';
import { boardEntries } from '../../src/board-state.mjs';
import { chatSections, groupingAfter } from '../../src/chat-projects.mjs';
import { preferenceNow, setPreference, usePreference } from '@/lib/server-preferences';
import { navigate, useWorkspace } from '@/lib/workspace';

export function useChats() {
  const { state } = useWorkspace();
  const tickets = usePreference('desktop.groupTickets'), repositories = usePreference('desktop.groupRepositories');
  const groups = usePreference('desktop.workspaces'), order = usePreference('desktop.projectOrder'), dismissed = usePreference('desktop.dismissedOffers');
  return useMemo(() => {
    const context = {
      groups, order, dismissed, grouping: { ticket: tickets, repositories }, homeProjectId: state.homeProjectId, seenFrom: state.board?.seenFrom, threads: state.shared?.threads, marks: state.shared?.marks, home: state.shared?.origin, sent: state.devices?.chats,
      projects: state.projects.filter(project => project.id !== state.homeProjectId),
    };
    return { context, ...chatSections(boardEntries({ runs: state.runs, board: state.board }), context) };
  }, [state, groups, order, dismissed, tickets, repositories]);
}

const saveGroups = groups => setPreference('desktop.workspaces', groups);

export function createProject({ name, projectIds = [], ticket, title }) {
  const taken = new Set(preferenceNow('desktop.workspaces').map(group => group.name.toLowerCase()));
  let unique = name.trim().slice(0, 56), count = 2;
  while (taken.has(unique.toLowerCase())) unique = `${name.trim().slice(0, 56)} ${count++}`;
  const group = { id: crypto.randomUUID(), name: unique, projectIds, ...(ticket && { ticket }), ...(title && { title: title.slice(0, 200) }) };
  saveGroups([...preferenceNow('desktop.workspaces'), group]);
  return group;
}

export const updateProject = (id, change) => saveGroups(preferenceNow('desktop.workspaces').map(group => group.id === id ? { ...group, ...change } : group));

export function deleteProject(id) {
  if (preferenceNow('desktop.scope') === id) setPreference('desktop.scope', '');
  return saveGroups(preferenceNow('desktop.workspaces').filter(group => group.id !== id));
}

export function sharedChange({ home, ...change }) {
  if (home === undefined) return change;
  const group = preferenceNow('desktop.workspaces').find(item => item.id === home);
  return { ...change, project: group ? { id: group.id, name: group.name, ticket: group.ticket, title: group.title } : null };
}

const groupingKeys = { ticket: 'desktop.groupTickets', repositories: 'desktop.groupRepositories' };
const dismissOffer = key => setPreference('desktop.dismissedOffers', [...preferenceNow('desktop.dismissedOffers').filter(item => item !== key), key].slice(-500));

export const resumeOffers = (kind, mode = 'ask') => setPreference(groupingKeys[kind], mode);

export function answerOffer(offer, accepted) {
  const grouping = Object.fromEntries(Object.entries(groupingKeys).map(([kind, key]) => [kind, preferenceNow(key)]));
  const { stopped, refusals } = groupingAfter({ grouping, refusals: preferenceNow('desktop.groupRefusals') }, offer.kind, Boolean(accepted));
  setPreference('desktop.groupRefusals', refusals);
  if (accepted) return { offer, group: createProject({ ...offer, ...accepted }) };
  dismissOffer(offer.key);
  if (stopped) resumeOffers(offer.kind, 'never');
  return { offer, stopped };
}

export function undoGroup(offer, group) {
  deleteProject(group.id);
  dismissOffer(offer.key);
}

const openProjectEvent = 'dispatch-open-project';
export const openProject = detail => window.dispatchEvent(new CustomEvent(openProjectEvent, { detail }));
export function onOpenProject(open) {
  const receive = event => open(event.detail);
  window.addEventListener(openProjectEvent, receive);
  return () => window.removeEventListener(openProjectEvent, receive);
}

export function moveSection(sections, id, target) {
  const ids = sections.map(section => section.id), from = ids.indexOf(id), to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return;
  ids.splice(to, 0, ...ids.splice(from, 1));
  setPreference('desktop.projectOrder', ids);
}

export const sortByUse = () => setPreference('desktop.projectOrder', []);
export const allChatsPath = (project = '') => `/chats/all${project && `?project=${encodeURIComponent(project)}`}`;

export function newChat(section, repository = section?.automatic ? section.projectIds[0] : null) {
  const scope = section && !section.automatic ? section.id : '';
  if (preferenceNow('desktop.scope') !== scope) setPreference('desktop.scope', scope);
  navigate(repository ? `/?repository=${encodeURIComponent(repository)}` : '/');
  window.dispatchEvent(new Event('dispatch-new-chat'));
}
