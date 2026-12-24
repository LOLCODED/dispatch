import { existsSync } from 'node:fs';
import { terminal } from '../catalog.mjs';
import { InputError } from '../engine.mjs';

const uses = (run, id) => run.projectId === id || run.linked?.some(member => member.projectId === id);

function inTheWay(live, { id, name }) {
  const { runs, store } = live.engine, linked = live.projects.find(project => project.linked?.includes(id));
  if (runs.some(run => !terminal.has(run.status) && uses(run, id))) return `A chat is still working in ${name}. Stop it or wait for it first.`;
  if ((store.state.workflows ?? []).some(policy => [policy.projectId, policy.connectionId].includes(id))) return `A workflow here uses ${name}. Move or delete that workflow first.`;
  return linked ? `${linked.name} is linked to ${name}. Remove that link first.` : null;
}

const regroup = (live, change) => {
  const groups = live.settingsRegistry.get('desktop.workspaces') ?? [], next = groups.map(change);
  return JSON.stringify(groups) === JSON.stringify(next) ? null : live.settingsRegistry.set('desktop.workspaces', next);
};

// Takes a repository off this device. Its folder is never touched, and its settings and id are kept, so its chats belong to
// it again when it comes back.
export async function rest(live, project) {
  const problem = inTheWay(live, project), { state } = live.engine.store, { id } = project;
  if (problem) throw new InputError(problem, 409);
  const groups = (live.settingsRegistry.get('desktop.workspaces') ?? []).filter(group => group.projectIds.includes(id)).map(group => group.id);
  await regroup(live, group => ({ ...group, projectIds: group.projectIds.filter(item => item !== id) }));
  state.restingProjects = [...(state.restingProjects ?? []).filter(item => item.project.id !== id), { project, groups }];
  live.projects.splice(live.projects.indexOf(project), 1);
  live.starters.remotes.forget(id);
  live.engine.store.save();
}

export async function wake(live, matches) {
  const { state } = live.engine.store;
  for (const entry of state.restingProjects ?? []) {
    const { project, groups } = entry;
    if (!existsSync(project.repositoryPath) || live.projects.some(item => item.repositoryPath === project.repositoryPath) || !await matches(project)) continue;
    state.restingProjects = state.restingProjects.filter(item => item !== entry);
    live.projects.push(project);
    await regroup(live, group => groups.includes(group.id) && !group.projectIds.includes(project.id) ? { ...group, projectIds: [...group.projectIds, project.id] } : group);
    live.engine.store.save();
    return project;
  }
  return null;
}
