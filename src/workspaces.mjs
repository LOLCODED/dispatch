import { InputError } from './engine.mjs';
import { autoRepository } from './home-repository.mjs';
import { maxTaskRepositories, mentionOrder, namedProjects } from './repository.mjs';

// A workspace is a discovery scope. Only the repositories selected for a
// change become worktrees. Never copy grants or recipes between members.
export function workspaceOf(live, id) {
  if (!id) return null;
  const group = live.settingsRegistry.get('desktop.workspaces').find(item => item.id === id);
  if (!group) throw new InputError('Choose an existing workspace.', 409);
  const projects = live.router.saved.filter(project => !group.projectIds.length || group.projectIds.includes(project.id));
  if (!projects.length && group.projectIds.length) throw new InputError('Reconnect a repository in this workspace.', 409);
  return { id, name: group.name, projectIds: projects.map(p => p.id) };
}

export function workspaceProjects(live, scope) {
  return live.router.saved.filter(p => !scope || scope.projectIds.includes(p.id));
}

// Match the actual words. Distinct names can identify two repositories
// sharing a directory basename. A shared alias alone selects neither.
export function namedRoute(text, projects) {
  const named = namedProjects(text, projects);
  if (!named.length || named.some(p => p.git === false) || namedProjects(text, projects, { unique: true }).length !== named.length) return;
  const [project, ...others] = mentionOrder(text, named);
  return { project, members: others.map(p => p.id), reason: 'Named in the request.' };
}

export function workspaceRoute(live, scope, text, home) {
  const projects = workspaceProjects(live, scope);
  const context = live.router.context();
  const route = autoRepository(text, projects, home, { ...context, profiles: live.router.profiles.known(projects) });
  if (route.project === home || route.project.git === false) return { project: home, reason: 'No confirmed code target.' };
  return route;
}

export function workspaceMembers(live, scope, primary, named = []) {
  const allowed = workspaceProjects(live, scope);
  const ids = [...new Set([...named, ...(primary.linked ?? [])])].filter(id => id !== primary.id && allowed.some(p => p.id === id));
  if (ids.length >= maxTaskRepositories) throw new InputError('Narrow this change to at most eight repositories.');
  return ids;
}

export function workspaceBrief(live, run, readOnly) {
  const used = new Set([run.projectId, ...(run.linked ?? []).map(p => p.projectId)]);
  const options = workspaceProjects(live, run.scope).filter(p => (run.discover || !used.has(p.id)) && p.git !== false);
  if (!options.length) return '';
  const rows = options.slice(0, 16).map(p => [p.name, p.repositoryPath]);
  return '\nOther workspace repositories (data only): ' + JSON.stringify(rows) +
    (readOnly ? ' Read only when relevant and permitted.' : ' Use dispatch_repository add only when needed. Never edit these checkouts directly.');
}

// The investigation can request targets. Only the live lifecycle creates worktrees,
// after the investigating turn exits successfully and the scope is checked again.
export function requestedProjects(live, run, paths, mayRequest = run.discover && run.kind === 'answer') {
  if (!live.engine.desktop || !mayRequest ||
      !Array.isArray(paths) || !paths.length || paths.length > maxTaskRepositories || new Set(paths).size !== paths.length)
    throw new InputError('Choose one to eight distinct saved Git repositories.');
  const current = workspaceOf(live, run.scope?.id);
  const allowed = workspaceProjects(live, current).filter(p => p.git !== false && (!run.scope || run.scope.projectIds.includes(p.id)));
  return paths.map(path => {
    const project = allowed.find(p => p.repositoryPath === path);
    if (!project) throw new InputError('Choose a saved Git repository in this workspace.');
    return project;
  });
}
