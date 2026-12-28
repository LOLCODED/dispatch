import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const waitMs = 5, abandonedMs = 5000, pause = new Int32Array(new SharedArrayBuffer(4));

// Written to the disk before it takes the place of the old one, so a crash or a power cut leaves one of the two whole.
export function writePrivate(path, value) {
  const temporary = `${path}.${process.pid}.tmp`, file = openSync(temporary, 'w', 0o600);
  try { writeFileSync(file, JSON.stringify(value, null, 2)); fsyncSync(file); } finally { closeSync(file); }
  renameSync(temporary, path);
}

function takeLock(lock) {
  try { closeSync(openSync(lock, 'wx', 0o600)); return true; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
  if (Math.abs(age) > abandonedMs) rmSync(lock, { force: true });
  return false;
}

// Each profile is a process of its own. Reading and writing back happen as one step, or one of them would undo the other.
export function withLock(path, change) {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  while (!takeLock(lock)) Atomics.wait(pause, 0, 0, waitMs);
  try { return change(); } finally { rmSync(lock, { force: true }); }
}
