import { existsSync } from 'node:fs';
import { git } from '../local-tools.mjs';
import { terminal } from '../catalog.mjs';

const atOnce = 8;
const lines = text => text.split('\n').filter(Boolean).length;

async function unsaved({ workspace, repository, branch }) {
  const files = await git(workspace, ['--no-optional-locks', 'status', '--porcelain']).then(lines, () => null);
  const commits = await git(workspace, ['rev-list', '--count', 'HEAD', '--not', '--remotes']).then(Number, () => 0);
  return files === null || files || commits ? [{ path: workspace, repository, branch, files, commits }] : [];
}

function worktrees(runs, root) {
  const own = runs.flatMap(run => [{ workspace: run.workspace, repository: run.project?.name, branch: run.branch }, ...(run.linked ?? []).map(member => ({ workspace: member.workspace, repository: member.name ?? member.project?.name, branch: member.branch }))]);
  return [...new Map(own.filter(item => item.workspace?.startsWith(root) && existsSync(item.workspace)).map(item => [item.workspace, item])).values()];
}

export function contentsOf({ engine, live, sync }) {
  const chats = sync.active ? sync.threads().threads.length : engine.runs.filter(run => run.mode === 'live' && !run.previousRunId && run.kind !== 'landing').length;
  return { chats, projects: live.settingsRegistry.get('desktop.workspaces')?.length ?? 0, widgets: live.widgets.items.length, workflows: engine.store.state.workflows?.length ?? 0 };
}

// Everything that leaves with a profile, and what has to stop first. Repositories themselves are never part of it.
export async function removalReport({ engine, live, terminals, sync, servers }) {
  const runs = engine.runs.filter(run => run.mode === 'live'), kept = worktrees(runs, live.workspaceRoot), found = [];
  for (let start = 0; start < kept.length; start += atOnce) found.push(...(await Promise.all(kept.slice(start, start + atOnce).map(unsaved))).flat());
  return {
    ...contentsOf({ engine, live, sync }),
    running: [...runs.filter(run => !terminal.has(run.status)).map(run => run.title), ...servers.chats().filter(chat => chat.mine && chat.state !== 'failed').map(chat => `${chat.title} (on ${chat.device})`)],
    terminals: terminals.list().filter(item => item.status === 'running').map(item => item.name), unsaved: found, stored: sync.config ? { origin: sync.config.origin, device: sync.config.name } : null,
  };
}
