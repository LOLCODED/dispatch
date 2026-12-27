import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { root as appRoot } from '../app-assets.mjs';
import { InputError } from '../engine.mjs';
import { processAlive, sameProcess } from '../process-identity.mjs';
import { deviceRoot } from './app-profiles.mjs';
import { localProfiles, primaryId, profileDirectory, readCatalog } from './catalog.mjs';

const startAttempts = 150, startStepMs = 100, stopAttempts = 100, stopStepMs = 50, graceAttempts = 10;

export function runningEndpoint(directory) {
  try {
    const { port, token, pid, started } = JSON.parse(readFileSync(join(directory, 'desktop.json'), 'utf8'));
    return sameProcess(pid, started) ? { port, token, pid } : null;
  } catch { return null; }
}

// The service outlives the app on purpose: closing the window keeps terminals and agents running.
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

// The app and another profile's service may both start one at the same moment. The one that loses leaves, and the other answers shortly after.
export async function connectService(options) {
  const existing = runningEndpoint(options.directory);
  if (existing) return existing;
  const service = launch(options), failed = new Promise((_, reject) => service.once('error', reject));
  failed.catch(() => {});
  for (let attempt = 0, left = startAttempts; attempt < left; attempt++) {
    await Promise.race([delay(startStepMs), failed]);
    const endpoint = runningEndpoint(options.directory);
    if (endpoint) return endpoint;
    if (service.exitCode !== null) left = Math.min(left, attempt + graceAttempts);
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
    if (!endpoints.some(({ pid }) => processAlive(pid))) return true;
    await delay(stopStepMs);
  }
  return false;
}

// What would be interrupted if these services stopped now.
export async function activityOf(endpoints) {
  const activity = await Promise.all(endpoints.map(endpoint => quitRequest(endpoint, { check: true }))), sum = key => activity.reduce((total, item) => total + (item[key] ?? 0), 0);
  return { running: sum('running'), chats: sum('chats'), working: activity.some(item => item.working), jobs: activity.flatMap(item => item.jobs ?? []) };
}

// Every profile is asked before any is stopped, so "Keep running" never leaves half of them down.
export async function quitServices(endpoints, confirm) {
  const live = endpoints.filter(({ pid }) => processAlive(pid));
  const { running, working, jobs } = await activityOf(live), busy = running > 0 || working;
  if (busy && !await confirm({ running, working, jobs })) return 'kept';
  await Promise.all(live.map(endpoint => quitRequest(endpoint, { confirmed: busy })));
  return await stopped(live) ? 'stopped' : 'unconfirmed';
}

// The services of this computer's profiles, one for each, found or started when something needs them.
export class LocalServices {
  starting = new Map();
  leaving = new Set();
  constructor({ dataDir, resources, node = process.execPath, root = appRoot }) { Object.assign(this, { root: deviceRoot(dataDir), options: { resources, node, root } }); }
  get catalog() { return readCatalog(this.root); }
  list() { return localProfiles(this.catalog); }
  folder(id) { return profileDirectory(this.root, { id }); }
  running(ids = [primaryId, ...this.list().map(({ id }) => id)]) { return [...new Set(ids)].map(id => runningEndpoint(this.folder(id))).filter(Boolean); }
  ensure(id) {
    if (id !== primaryId && !this.list().some(profile => profile.id === id)) throw new InputError('This profile is no longer kept here.', 404);
    if (this.closed) throw new InputError('This service is stopping.', 503);
    if (this.leaving.has(id)) throw new InputError('This profile is moving. Try again in a moment.', 409);
    if (!this.starting.has(id)) this.starting.set(id, connectService({ ...this.options, directory: this.folder(id) }).finally(() => this.starting.delete(id)));
    return this.starting.get(id);
  }
  // Nothing may start the profile again between its stop and what follows, or it would run on in a folder that has moved.
  async stopFor(id, then) {
    this.leaving.add(id);
    try {
      await Promise.allSettled([this.starting.get(id)]);
      if (await quitServices(this.running([id]), () => false) !== 'stopped') throw new InputError('Something in this profile is still running.', 409);
      return then();
    } finally { this.leaving.delete(id); }
  }
  // A service that is still starting is not listed as running yet, so it is waited for and stopped as well.
  async close(ids) {
    this.closed = true;
    await Promise.allSettled(this.starting.values());
    return quitServices(this.running(ids), () => true);
  }

  // Only another service of this computer presents the token itself. A page never can.
  async call(id, path, data) {
    const { port, token } = await this.ensure(id);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(data), signal: AbortSignal.timeout(60_000) });
    const result = await response.json();
    if (!response.ok) throw new InputError(result.error ?? 'That profile did not answer.', response.status);
    return result;
  }
}
