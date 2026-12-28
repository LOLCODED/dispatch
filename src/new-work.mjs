import { homedir } from 'node:os';
import { dirname } from 'node:path';

// Where most saved repositories are, which is where the operator looks for one more.
export function newWorkFolder(projects, home = homedir()) {
  const counts = new Map();
  for (const { repositoryPath } of projects) if (repositoryPath && repositoryPath !== home) counts.set(dirname(repositoryPath), (counts.get(dirname(repositoryPath)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? home;
}

export const newWorkBrief = projects => ` This chat's own folder is private and temporary. Something new that should last, such as an app, gets a named folder of its own in ${newWorkFolder(projects)} with a Git repository, unless the operator names another place. Never write into an existing folder there. Say where it is.`;
