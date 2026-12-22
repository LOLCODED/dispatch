import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { git } from './local-tools.mjs';
import { ticketConnections, ticketSources } from './ticket-sources.mjs';
import { workspaceProjects } from './workspaces.mjs';

const keepsReadOnly = [
  /^\s*read[- ]only\b/im,
  /\b(?:stay|keep (?:this|it)|strictly|remain) read[- ]only\b/i,
  /\b(?:do not|don't|don’t|never|without) (?:chang|edit|modify|touch|writ)(?:e|ing|ying)? (?:anything|any (?:files|code)|files)\b/i,
];

export const requiresReadOnly = text => keepsReadOnly.some(pattern => pattern.test(text));

// Only text the owner typed can carry their access. Tickets, alerts and workflow findings can hold other people's
// instructions, so any answer without this grant, including one saved by an older version, stays read-only.
export function chatAccess(ownerAccess, text) {
  return { ...(ownerAccess !== undefined && { ownerAccess }), readOnly: ownerAccess !== true || requiresReadOnly(text) };
}

export const readOnlyChat = run => run.kind === 'answer' && run.readOnly !== false;
export const mayRequestWorktrees = run => run.kind === 'answer' && (!readOnlyChat(run) || (run.discover === true && run.ownerAccess !== true));

export const chatCheckouts = (live, run) => workspaceProjects(live, run.scope).filter(project => project.git !== false);

async function checkoutState(project) {
  try { return await git(project.repositoryPath, ['--no-optional-locks', 'status', '--porcelain']); } catch { return null; }
}

export async function checkoutStates(projects) {
  return new Map(await Promise.all(projects.map(async project => [project.id, { name: project.name, state: await checkoutState(project) }])));
}

export const changedCheckouts = (before, after) => [...before]
  .filter(([id, { state }]) => state !== null && after.get(id)?.state !== null && after.get(id)?.state !== state).map(([, { name }]) => name);

// A chat without a repository has no connector settings of its own, so it reads through the one connection its workspace makes clear.
export function chatConnections(live, run) {
  if (run.projectId !== null || run.ownerAccess === undefined || !live.registry) return [];
  const projects = workspaceProjects(live, run.scope);
  return ticketSources(live).flatMap(({ connector }) => {
    const connections = ticketConnections(live, connector, projects, !run.scope);
    return connections.length === 1 ? [{ connector, project: connections[0].project }] : [];
  });
}

// Chats read saved checkouts in place; edits belong in the worktrees dispatch creates, where they are checked and committed.
export function chatSandbox(access, checkouts) {
  if (access.fullAccess) return access;
  return {
    ...access, protectedRoots: checkouts,
    writableRoots: access.writableRoots.filter(root => !checkouts.includes(root) && !checkouts.includes(dirname(root))),
    ...(access.reads && { reads: { ...access.reads, allowRead: [...new Set([...access.reads.allowRead, ...checkouts])].filter(path => existsSync(path)) } }),
  };
}
