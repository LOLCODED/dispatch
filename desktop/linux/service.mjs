import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const startAttempts = 150, startStepMs = 100, stopAttempts = 100, stopStepMs = 50;

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export function runningEndpoint(directory) {
  try {
    const { port, token, pid } = JSON.parse(readFileSync(join(directory, 'desktop.json'), 'utf8'));
    return pid > 0 && alive(pid) ? { port, token, pid } : null;
  } catch { return null; }
}

// The service outlives this app on purpose: closing the window keeps terminals and agents running.
function launch({ directory, resources, node, root }) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const log = openSync(join(directory, 'service.log'), 'a', 0o600);
  const service = spawn(node, ['src/server.mjs'], {
    cwd: root, detached: true, stdio: ['ignore', 'ignore', log],
    env: { ...process.env, DISPATCH_DATA_DIR: directory, DISPATCH_DESKTOP: resources, PORT: '0' },
  });
  closeSync(log);
  service.unref();
  return service;
}

export async function connectService(options) {
  const existing = runningEndpoint(options.directory);
  if (existing) return existing;
  const service = launch(options), failed = new Promise((_, reject) => service.once('error', reject));
  failed.catch(() => {});
  for (let attempt = 0; attempt < startAttempts; attempt++) {
    await Promise.race([delay(startStepMs), failed]);
    const endpoint = runningEndpoint(options.directory);
    if (endpoint) return endpoint;
    if (service.exitCode !== null) break;
  }
  throw new Error(`The local service did not start. See ${join(options.directory, 'service.log')}.`);
}

async function quitRequest({ port, token }, body) {
  const response = await fetch(`http://127.0.0.1:${port}/api/desktop/quit`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('The local service refused to stop.');
  return response.json();
}

async function stopped(endpoints) {
  for (let attempt = 0; attempt < stopAttempts; attempt++) {
    if (!endpoints.some(({ pid }) => alive(pid))) return true;
    await delay(stopStepMs);
  }
  return false;
}

// Every profile is asked before any is stopped, so "Keep running" never leaves half of them down.
export async function quitServices(endpoints, confirm) {
  const live = endpoints.filter(({ pid }) => alive(pid));
  const activity = await Promise.all(live.map(endpoint => quitRequest(endpoint, { check: true })));
  const running = activity.reduce((total, item) => total + item.running, 0), working = activity.some(item => item.working), busy = running > 0 || working;
  if (busy && !await confirm({ running, working })) return 'kept';
  await Promise.all(live.map(endpoint => quitRequest(endpoint, { confirmed: busy })));
  return await stopped(live) ? 'stopped' : 'unconfirmed';
}

export function quitWarning({ running, working }) {
  const effects = [running && `end ${running} live terminal${running === 1 ? '' : 's'}`, working && 'interrupt work in progress'].filter(Boolean);
  return `Quitting will ${effects.join(' and ')}. Unsaved work may be lost. Close the window instead to keep work running.`;
}
