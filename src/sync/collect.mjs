import { firstLines } from '../agent-message.mjs';
import { terminal } from '../catalog.mjs';
import { rootOf } from '../conversations.mjs';
import { git } from '../local-tools.mjs';
import { shownFiles } from '../shown.mjs';
import { redact } from '../redact.mjs';
import { repositoryPlace } from '../devices/repositories.mjs';

const limits = { request: 12_000, answer: 40_000, title: 200, files: 200 };
const text = (value, limit) => redact(value ?? '').slice(0, limit);

// The same repository is written many ways: SSH or HTTPS, with or without a user and ".git".
export function normalizeRemote(value) {
  const match = /^(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?([^:/\s]+)(?::\d+(?=\/))?[:/](.+?)(?:\.git)?\/*$/i.exec(String(value ?? '').trim());
  return match && /^[\w-]+(?:\.[\w-]+)+$/.test(match[1]) ? `${match[1]}/${match[2].replace(/^\/+/, '')}`.toLowerCase() : null;
}

export class RepositoryRemotes {
  found = new Map();
  places = new Map();
  constructor(readGit = git) { this.git = readGit; }
  async of(path) {
    if (!path) return null;
    if (!this.found.has(path)) this.found.set(path, await this.git(path, ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }).then(normalizeRemote, () => null));
    return this.found.get(path);
  }
  async place(path) {
    if (!path) return null;
    if (!this.places.has(path)) this.places.set(path, await this.git(path, ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }).then(repositoryPlace, () => null));
    return this.places.get(path);
  }
  forget() { this.found.clear(); this.places.clear(); }
}

export const shareable = run => run.mode === 'live' && run.kind !== 'landing' && terminal.has(run.status) && Boolean(run.finishedAt);

// Changes when anything a turn record holds may have changed, so unchanged runs cost nothing.
export const signature = run => JSON.stringify([run.status, run.finishedAt, run.headSha, run.delivery?.pushedAt, run.delivery?.pr?.state, run.delivery?.pr?.url, run.landed?.pushed && run.landed.commit]);

// Where another device finds the change: the base branch once it was pushed there, otherwise the task's own branch.
const savedAt = run => run.landed?.pushed && run.landed.commit ? { branch: run.landed.target, commit: run.landed.commit, pushed: true }
  : { branch: run.headSha ? run.branch ?? null : null, commit: run.headSha ?? null, pushed: Boolean(run.delivery?.pushedAt) };

async function changedFiles(run, readGit) {
  if (!run.baseSha || !run.headSha) return [];
  const output = await readGit(run.project.repositoryPath, ['diff', '--name-only', run.baseSha, run.headSha], { timeoutMs: 10_000 }).catch(() => '');
  return output.split('\n').filter(Boolean).slice(0, limits.files);
}

async function repositoriesOf(run, projects, remotes) {
  const ids = [run.projectId, ...(run.linked ?? []).map(member => member.projectId)];
  const used = projects.filter(project => ids.includes(project.id));
  return Promise.all(used.map(async project => ({ name: project.name, remote: await remotes.of(project.repositoryPath), place: await remotes.place(project.repositoryPath) })));
}

export async function turnBody(run, { runs, projects, project, remotes, readGit = git }) {
  const root = rootOf(run, new Map(runs.map(item => [item.id, item]))), pr = run.delivery?.pr, shown = shownFiles(run);
  return {
    chat: root.shared?.chatId ?? root.id, previous: run.previousRunId ?? run.shared?.previous ?? null,
    title: text(run.title, limits.title), request: text(run.input, limits.request), answer: firstLines(redact(run.question || run.summary || ''), limits.answer), status: run.status,
    project, repositories: await repositoriesOf(run, projects, remotes), files: await changedFiles(run, readGit),
    ...savedAt(run), pr: pr?.url ? { number: pr.number, url: pr.url, state: pr.state } : null,
    provider: run.provider ?? null, model: run.execution?.model ?? null, createdAt: run.createdAt, finishedAt: run.finishedAt, ...(shown.length && { shown }),
  };
}
