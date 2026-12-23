import { refusalReason } from '../branch-push.mjs';
import { InputError } from '../engine.mjs';
import { git } from '../local-tools.mjs';

const freshMs = 60_000, pushTimeoutMs = 120_000, counted = new Map();

const hasRemote = path => git(path, ['remote']).then(Boolean, () => false);

// Commits on the base branch that no remote has. Counted at most once a minute, because this runs for every repository.
export async function unpushed({ repositoryPath, baseBranch, git: tracked }, { now = false } = {}) {
  if (tracked === false) return 0;
  const key = `${repositoryPath}\n${baseBranch}`, known = counted.get(key);
  if (!now && known && Date.now() - known.at < freshMs) return known.count;
  const count = !await hasRemote(repositoryPath) ? 0 : await git(repositoryPath, ['rev-list', '--count', `refs/heads/${baseBranch}`, '--not', '--remotes'], { timeoutMs: 10_000 }).then(Number, () => 0);
  counted.set(key, { count, at: Date.now() });
  return count;
}

export async function pushBase(live, project) {
  const { branches } = live.landings.pushing, { repositoryPath, baseBranch } = project;
  branches.requireSwitch(project);
  const remote = await branches.remote({ project, root: repositoryPath, target: baseBranch });
  try { await git(repositoryPath, ['push', remote, `refs/heads/${baseBranch}:refs/heads/${baseBranch}`], { timeoutMs: pushTimeoutMs }); }
  catch (error) { throw new InputError(`${project.name} was not pushed: ${refusalReason(error)}`, 409); }
  await unpushed(project, { now: true });
}
