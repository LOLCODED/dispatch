import { git } from './local-tools.mjs';

export const short = sha => sha.slice(0, 12);

export async function checkoutOf(root, branch, signal) {
  const blocks = (await git(root, ['worktree', 'list', '--porcelain'], { signal })).split('\n\n');
  const block = blocks.find(entry => entry.split('\n').includes(`branch refs/heads/${branch}`));
  return block?.match(/^worktree (.+)$/m)?.[1] ?? null;
}

export const changedPaths = (cwd, range, signal) => git(cwd, ['diff', '--name-only', '--no-renames', '-z', ...range], { signal }).then(output => output.split('\0').filter(Boolean));
export const listed = files => `${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`;

// Git keeps uncommitted edits through a fast-forward unless the landing changes the same files, so only those block it.
export async function checkoutConflicts(root, target, touched, signal) {
  const path = await checkoutOf(root, target, signal);
  const files = path ? (await changedPaths(path, ['HEAD'], signal)).filter(file => touched.has(file)) : [];
  return { path, files };
}

export async function restore(workspace, sha, signal) {
  for (const args of [['merge', '--abort'], ['cherry-pick', '--abort']]) await git(workspace, args, { signal }).catch(() => {});
  await git(workspace, ['reset', '--hard', sha], { signal });
  await git(workspace, ['clean', '-fd'], { signal });
}

export async function moveTarget({ root, target, head, baseSha, touched }, signal) {
  const { path, files } = await checkoutConflicts(root, target, touched, signal);
  if (files.length) throw new Error(`${target} has uncommitted changes to ${listed(files)} at ${path}.`);
  if (path) await git(path, ['merge', '--ff-only', head], { signal });
  else await git(root, ['update-ref', `refs/heads/${target}`, head, baseSha], { signal });
}

// A lane is one repository the landing moves: the task's own, or one of its linked repositories (run.linked).
export const lanes = run => [...(run.landing.target ? [{ lane: null, project: run.project, label: run.landing.target, root: run.project.repositoryPath, target: run.landing.target, workspace: run.workspace, baseSha: run.baseSha }] : []),
  ...(run.linked ?? []).map(lane => ({ lane, project: lane.project, label: `${lane.name} ${lane.baseBranch}`, root: lane.project.repositoryPath, target: lane.baseBranch, workspace: lane.workspace, baseSha: lane.baseSha }))];
