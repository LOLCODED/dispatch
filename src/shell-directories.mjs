import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { InputError } from './engine.mjs';
import { digest } from './local-tools.mjs';
import { workspaceOf } from './workspaces.mjs';

// Check Git's worktree registration in both directions. A directory left behind
// after removal (or a different checkout at the same path) is not a worktree.
function metadata(path) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size > 8192) throw new Error();
  return readFileSync(path, 'utf8').trimEnd();
}

function gitDir(path) {
  const dot = join(path, '.git');
  if (lstatSync(dot).isDirectory()) return dot;
  const pointer = metadata(dot);
  if (!pointer.startsWith('gitdir: ')) throw new Error();
  return realpathSync(resolve(path, pointer.slice(8)));
}

function registered(source, path, branch) {
  const root = gitDir(source);
  const common = join(root, 'commondir');
  const repository = lstatSync(common, { throwIfNoEntry: false }) ? realpathSync(resolve(root, metadata(common))) : root;
  const admin = gitDir(path);
  return dirname(admin) === join(repository, 'worktrees') &&
    realpathSync(resolve(admin, metadata(join(admin, 'gitdir')))) === join(path, '.git') &&
    metadata(join(admin, 'HEAD')) === 'ref: refs/heads/' + branch;
}

// Only run-owned locations qualify. Routing candidates, ticket readers, source
// checkouts of change runs and other members of the workspace are not choices.
export function shellDirectories(engine, run) {
  if (run.mode !== 'live' || !['answer', 'change'].includes(run.kind) || run.supersededBy || run.worktreeRemovedAt)
    throw new InputError('Open the latest conversation with an available working directory.', 409);
  const scope = workspaceOf(engine.live, run.scope?.id);
  const chain = new Set();
  let first = run;
  while (first.previousRunId && !chain.has(first.id)) {
    chain.add(first.id);
    first = engine.get(first.previousRunId);
  }
  chain.add(first.id);
  return [run, ...(run.linked ?? [])].map(item => {
    const { workspace: path, projectId, project } = item;
    const conversation = projectId === null && run.kind === 'answer' && item === run;
    const kind = conversation ? 'Conversation' : project.git === false ? 'Folder' : run.kind === 'answer' ? 'Repository' : 'Worktree';
    const name = conversation ? 'Conversation' : project.name;
    const unavailable = error => ({ id: digest([run.id, projectId, 'unavailable']), name, path: '', kind, error });
    const saved = engine.live.projects.find(p => p.id === projectId);
    if (!conversation && (!saved || saved.repositoryPath !== project.repositoryPath || saved.git !== project.git ||
        scope && (!scope.projectIds.includes(projectId) || !run.scope.projectIds.includes(projectId))))
      return unavailable('This connection changed. Check the repository and workspace.');
    if (!path || item.worktreeRemovedAt) return unavailable('The working directory was removed.');
    if (kind === 'Worktree' && (!item.baseSha || !item.branch)) return unavailable('The worktree is not ready. Try again after preparation.');
    try {
      const cwd = realpathSync(path);
      const root = realpathSync(engine.dataDir);
      if (conversation) {
        if (cwd !== join(root, 'conversations', first.id) || path !== project.repositoryPath) throw new Error();
      } else {
        const source = saved.repositoryPath;
        if (realpathSync(source) !== source) throw new Error();
        if (kind === 'Worktree') {
          const folder = basename(path);
          if (cwd !== join(root, 'live-workspaces', folder) ||
              ![...chain].some(id => item === run ? folder === id : folder.startsWith(id + '-')) ||
              !registered(source, cwd, item.branch)) throw new Error();
        } else if (cwd !== source || kind === 'Repository' && !lstatSync(gitDir(cwd)).isDirectory()) throw new Error();
      }
      const stat = lstatSync(path);
      if (!stat.isDirectory()) throw new Error();
      // A continuation keeps its shell, but a replacement directory or an
      // unrelated conversation in the same checkout needs a fresh selection.
      const id = digest([first.id, projectId, cwd, stat.dev, stat.ino, stat.birthtimeMs]);
      return { id, name, path: cwd, kind, projectId };
    } catch {
      return unavailable('The working directory is missing or changed. Check its location and try again.');
    }
  });
}
