export function pushLabel(run, verb = 'Push') {
  const repositories = run.repositories ?? [], branches = [...new Set(repositories.map(item => item.baseBranch))];
  const where = branches.length === 1 ? `to ${branches[0]}` : repositories.length ? '' : `to ${run.baseBranch}`;
  return [verb, where, repositories.length > 1 && `in ${repositories.length} repositories`].filter(Boolean).join(' ');
}
