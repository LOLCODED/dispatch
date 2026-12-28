import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'EPERM') return true; if (error.code !== 'ESRCH') throw error; return false; }
}

// A restarted container hands out the same process ids again, so an id alone does not say it is the same process.
export function processStarted(pid) {
  try { return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[19]; } catch { return null; }
}

export const programOf = pid => spawnSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' }).stdout?.trim() ?? '';

export function sameProcess(pid, started) {
  if (!Number.isSafeInteger(pid) || pid < 1 || !processAlive(pid)) return false;
  const now = started && processStarted(pid);
  return !now || now === started;
}
