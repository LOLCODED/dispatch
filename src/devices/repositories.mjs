import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { InputError } from '../engine.mjs';
import { git } from '../local-tools.mjs';
import { runProcess } from '../process.mjs';
import { fullEnvironment } from '../shell-environment.mjs';

const hostShape = /^[\w-]+(?:\.[\w-]+)+(?::\d{1,5})?$/, pathShape = /^[\w][\w.~+%/ -]{0,300}$/;

// The parts of a remote address that say where a repository is, without any user name or token it carries.
export function repositoryPlace(value) {
  const text = String(value ?? '').trim();
  const url = /^(https|ssh):\/\/(?:[^@/\s]+@)?([^/\s]+)\/(.+)$/i.exec(text), short = url ? null : /^(?:[^@/\s]+@)([^:/\s]+):(?!\/\/)(.+)$/.exec(text);
  const [host, path] = url ? [url[2], url[3]] : short ? [short[1], short[2]] : [];
  const place = { host, path: path?.replace(/^\/+|\/+$/g, ''), ssh: Boolean(short) || /^ssh:/i.test(text) };
  return validPlace(place) ? place : null;
}

export const validPlace = place => hostShape.test(place?.host ?? '') && pathShape.test(place.path ?? '') && !place.path.split('/').includes('..') && typeof place.ssh === 'boolean';

const addresses = ({ host, path, ssh }) => {
  const https = `https://${host}/${path}`, bySsh = `ssh://git@${host}/${path}`;
  return ssh ? [bySsh, https] : [https, bySsh];
};

function freeFolder(root, path) {
  const name = basename(path).replace(/\.git$/, '').replace(/^\.+/, '') || 'repository';
  for (let suffix = 1; suffix < 100; suffix++) { const folder = join(root, suffix === 1 ? name : `${name}-${suffix}`); if (!existsSync(folder)) return folder; }
  throw new InputError(`Remove some copies of ${name} first.`, 409);
}

const cloneEnvironment = () => ({ ...fullEnvironment(), GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new' });

// Another profile on this device may have cloned it already.
async function clonedBefore(root, place) {
  const same = ({ host, path }) => `${host}/${path.replace(/\.git$/, '')}`.toLowerCase();
  for (const name of readdirSync(root).filter(item => !item.startsWith(unfinished))) {
    const found = await git(join(root, name), ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }).then(repositoryPlace, () => null);
    if (found && same(found) === same(place)) return join(root, name);
  }
  return null;
}

const steps = { 'Receiving objects': 'Downloading', 'Resolving deltas': 'Unpacking', 'Updating files': 'Writing files' };
export function cloneProgress(text) {
  const [, name, percent] = [...text.matchAll(/(Receiving objects|Resolving deltas|Updating files):\s+(\d{1,3})%/g)].at(-1) ?? [];
  return name ? { step: steps[name], percent: Number(percent) } : null;
}

// Git ends a refusal with advice. The line that says what happened comes before it.
export function gitProblem(output) {
  const lines = output.split(/[\r\n]+/).map(line => line.trim()).filter(line => line && !cloneProgress(line));
  const told = lines.find(line => /permission denied|could not resolve|connection (?:refused|timed out)|host key verification failed|not found|authentication failed/i.test(line));
  return (told ?? lines.findLast(line => /^(?:fatal|error):/i.test(line)) ?? lines.at(-1) ?? 'no reason').slice(0, 200);
}

const unfinished = '.cloning-';
// A clone gets its own name only once it is whole, so one that was cut off is never taken for a repository.
async function cloneTo(folder, address, { root, execute, onProgress }) {
  const partial = join(root, `${unfinished}${randomUUID()}`);
  const onStderr = chunk => { const progress = cloneProgress(chunk.toString()); if (progress) onProgress?.(progress); };
  const result = await execute('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', 'clone', '--progress', '--', address, partial], { cwd: root, inheritEnv: false, env: cloneEnvironment(), timeoutMs: null, onStderr });
  if (result.exitCode === 0) { renameSync(partial, folder); return null; }
  rmSync(partial, { recursive: true, force: true });
  return gitProblem(result.output);
}

// Tries every way this device may reach the repository, with its own Git sign-in.
export async function cloneFrom(place, folder, { execute = runProcess, onProgress } = {}) {
  const problems = [];
  for (const address of addresses(place)) {
    const problem = await cloneTo(folder, address, { root: dirname(folder), execute, onProgress });
    if (!problem) return;
    problems.push(problem);
  }
  throw new InputError(`This device could not clone ${place.path}. Check that the repository still exists there and that this device is signed in to Git for ${place.host}. Git said: ${problems[0]}`, 409);
}
export async function newestCommit(place, { execute = runProcess } = {}) {
  for (const address of addresses(place)) {
    const result = await execute('git', ['-c', 'protocol.ext.allow=never', 'ls-remote', '--', address, 'HEAD'], { cwd: homedir(), inheritEnv: false, env: cloneEnvironment(), timeoutMs: 20_000 });
    const commit = result.exitCode === 0 && /([a-f0-9]{40,64})\s+HEAD/.exec(result.output)?.[1];
    if (commit) return commit;
  }
  throw new InputError(`This device could not look at ${place.path}.`, 409);
}

// Clones with whatever Git credentials this device already has. It never asks for one and never receives one.
export async function cloneRepository(place, { root = join(homedir(), 'dispatch-repositories'), execute = runProcess, onProgress } = {}) {
  if (!validPlace(place)) throw new InputError('This repository has no address this device can clone.');
  mkdirSync(root, { recursive: true });
  const known = await clonedBefore(root, place);
  if (known) return known;
  const folder = freeFolder(root, place.path);
  await cloneFrom(place, folder, { execute, onProgress });
  return folder;
}

export async function defaultBranch(folder) {
  return git(folder, ['branch', '--show-current']);
}
