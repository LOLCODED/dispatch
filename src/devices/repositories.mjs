import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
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
  for (const name of readdirSync(root)) {
    const found = await git(join(root, name), ['remote', 'get-url', 'origin'], { timeoutMs: 5000 }).then(repositoryPlace, () => null);
    if (found && same(found) === same(place)) return join(root, name);
  }
  return null;
}

// Clones with whatever Git credentials this device already has. It never asks for one and never receives one.
export async function cloneRepository(place, { root = join(homedir(), 'dispatch-repositories'), execute = runProcess } = {}) {
  if (!validPlace(place)) throw new InputError('This repository has no address this device can clone.');
  mkdirSync(root, { recursive: true });
  const known = await clonedBefore(root, place);
  if (known) return known;
  const folder = freeFolder(root, place.path), problems = [];
  for (const address of addresses(place)) {
    const result = await execute('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', 'clone', '--', address, folder], { cwd: root, inheritEnv: false, env: cloneEnvironment(), timeoutMs: null });
    if (result.exitCode === 0) return folder;
    problems.push(result.output.trim().split('\n').at(-1)?.slice(0, 200));
  }
  throw new InputError(`This device could not clone ${place.path}. Sign in to Git for ${place.host} on it, then try again. Git said: ${problems[0]}`, 409);
}

export async function defaultBranch(folder) {
  return git(folder, ['branch', '--show-current']);
}
