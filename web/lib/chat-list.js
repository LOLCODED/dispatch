import { useMemo } from 'react';
import { boardEntries } from '../../src/board-state.mjs';
import { chatSections } from '../../src/chat-projects.mjs';
import { preferenceNow, setPreference, usePreference } from '@/lib/server-preferences';
import { navigate, useWorkspace } from '@/lib/workspace';

export function useChats() {
  const { state } = useWorkspace();
  const groups = usePreference('desktop.workspaces'), order = usePreference('desktop.projectOrder'), dismissed = usePreference('desktop.dismissedOffers');
  return useMemo(() => {
    const context = {
      groups, order, dismissed, homeProjectId: state.homeProjectId, seenFrom: state.board?.seenFrom, threads: state.shared?.threads,
      projects: state.projects.filter(project => project.id !== state.homeProjectId),
    };
    return { context, ...chatSections(boardEntries({ runs: state.runs, board: state.board }), context) };
  }, [state, groups, order, dismissed]);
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

// Another device knows a project by its name or ticket, not by this device's id for it.
export function sharedChange({ home, ...change }) {
  if (home === undefined) return change;
  const group = preferenceNow('desktop.workspaces').find(item => item.id === home);
  return { ...change, project: group ? { name: group.name, ticket: group.ticket, title: group.title } : null };
}

export const dismissOffer = key => setPreference('desktop.dismissedOffers', [...preferenceNow('desktop.dismissedOffers').filter(item => item !== key), key].slice(-500));

export function moveSection(sections, id, target) {
  const ids = sections.map(section => section.id), from = ids.indexOf(id), to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return;
  ids.splice(to, 0, ...ids.splice(from, 1));
  setPreference('desktop.projectOrder', ids);
}

export function newChat(section) {
  const scope = section && !section.automatic ? section.id : '';
  if (preferenceNow('desktop.scope') !== scope) setPreference('desktop.scope', scope);
  navigate(section?.automatic ? `/?repository=${section.projectIds[0]}` : '/');
  window.dispatchEvent(new Event('dispatch-new-chat'));
}
