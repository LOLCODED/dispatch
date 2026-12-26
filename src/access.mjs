import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { InputError } from './engine.mjs';
import { approvalModes } from './approval-modes.mjs';

// From narrow to wide. The first two are walls around folders; new choices offer `ask`, `auto` and `full`.
export const reachModes = ['worktrees', 'home', 'full'];
export const accessModes = ['worktrees', 'home', ...approvalModes, 'full'];

// The narrower of two access modes, so a limit can only ever take access away.
export const lowerAccess = (a, b) => accessModes[Math.min(accessModes.indexOf(a), accessModes.indexOf(b))];

export const accessMode = state => accessModes.includes(state.accessMode) ? state.accessMode : 'home';

export function setAccessMode(store, mode) {
  if (!accessModes.includes(mode)) throw new InputError('Choose ask, auto, full, worktrees or home access.');
  store.state.accessMode = mode; store.save();
  return mode;
}

export function setToolApprovals(store, tools) {
  if (!Array.isArray(tools) || tools.length > 200 || tools.some(tool => typeof tool !== 'string' || !tool.trim() || tool.length > 200)) throw new InputError('List tool names, up to 200.');
  store.state.toolApprovals = [...new Set(tools.map(tool => tool.trim()))]; store.save();
  return store.state.toolApprovals;
}

export const switchOn = (state, key) => state[key] === true;

export function setSwitch(store, key, enabled) {
  if (typeof enabled !== 'boolean') throw new InputError(`${key} is on or off.`);
  store.state[key] = enabled; store.save();
  return enabled;
}

export function sandboxAccess(mode) {
  if (mode === 'full') return { fullAccess: true, writableRoots: [] };
  if (approvalModes.includes(mode)) return { fullAccess: false, approvals: mode, writableRoots: [] };
  return { fullAccess: false, writableRoots: [realpathSync(mode === 'worktrees' ? tmpdir() : homedir())] };
}

// Worktrees-only access closes the home folder to the sandbox's commands, then reopens the task's worktrees, the Git
// metadata they point at and the Node install that runs their tools, so other checkouts and their history stay unread.
export function worktreeReads(worktrees, repositories, node = process.execPath) {
  const home = realpathSync(homedir()), gitDirs = repositories.map(path => join(path, '.git'));
  return { reads: { denyRead: [home], allowRead: [...new Set([...worktrees, ...gitDirs, dirname(dirname(node)), join(home, '.gitconfig'), join(home, '.config', 'git')])] }, gitDirs };
}
