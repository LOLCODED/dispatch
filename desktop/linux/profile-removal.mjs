import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { localProfiles, primaryId, profileDirectory } from './profiles.mjs';
import { quitServices } from './service.mjs';

const shared = new Set(['Profiles', 'Browser', 'profiles.json', 'profiles.json.tmp', 'servers.json']), stagedName = 'dispatch profile, deleted';
const staging = root => join(root, stagedName);

function move(from, to, names) {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const done = [];
  try { for (const name of names) { renameSync(join(from, name), join(to, name)); done.push(name); } }
  catch (error) { for (const name of done) renameSync(join(to, name), join(from, name)); throw error; }
}

// The first profile shares its folder with the profile list, so only its own files are set apart. A crash in between is undone here.
export function restoreStaged(root) {
  if (!existsSync(staging(root))) return;
  move(staging(root), root, readdirSync(staging(root)).filter(name => !existsSync(join(root, name))));
  if (!readdirSync(staging(root)).length) rmdirSync(staging(root));
}

function setApart(root, profile) {
  if (profile.id !== primaryId) return profileDirectory(root, profile);
  restoreStaged(root);
  move(root, staging(root), readdirSync(root).filter(name => !shared.has(name) && name !== stagedName));
  return staging(root);
}

// Moves a stopped profile's folder to the trash, or removes it for good only when that was asked for. Nothing is lost on failure.
export async function discard(root, profile, { trash, permanent = false }) {
  const folder = setApart(root, profile);
  if (!existsSync(folder)) return;
  try { if (permanent) rmSync(folder, { recursive: true }); else await trash(folder); }
  catch (error) { if (profile.id === primaryId) restoreStaged(root); throw new Error(permanent ? `It could not be deleted: ${error.message}` : 'It could not be moved to the trash.', { cause: error }); }
}

export async function askService({ port, token }, path, body) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000),
    headers: { authorization: `Basic ${Buffer.from(`desktop:${token}`).toString('base64')}`, ...(body && { 'content-type': 'application/json' }) },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The profile’s service did not answer.');
  return result;
}

export const removalReport = endpoint => askService(endpoint, '/api/devices/removal');

export function refusal({ running, terminals }) {
  const parts = [running.length && `Stop ${running.map(title => `“${title}”`).join(', ')}`, terminals.length && `Close ${terminals.length === 1 ? 'the terminal' : 'the terminals'} ${terminals.join(', ')}`].filter(Boolean);
  return parts.length ? `${parts.join('. ')} first.` : null;
}

// Stops everything this profile does and takes this computer off the server that stores it. A server that is off cannot prevent it.
export async function retire(endpoint, { erase }) {
  const report = await removalReport(endpoint), problem = refusal(report);
  if (problem) throw new Error(problem);
  const { left, erased } = report.stored ? await askService(endpoint, '/api/shared/disconnect', { erase, force: true }) : { left: true, erased: false };
  if (await quitServices([endpoint], () => false) !== 'stopped') throw new Error('Something in this profile is still running. Stop it, then try again.');
  return { stored: report.stored, left, erased };
}

export const otherProfile = (catalog, id) => localProfiles(catalog).find(profile => profile.id !== id);

export function outcome(name, { stored, left, erased }, { permanent, erase }) {
  const host = stored && new URL(stored.origin).host;
  return [`${name} was ${permanent ? 'deleted for good' : 'moved to the trash'}.`,
    stored && !left && `${host} could not be reached. Remove this computer there too, under Settings, Devices.`,
    stored && erase && !erased && `What this computer sent to ${host} is still there.`,
    stored && !erase && `Its copy on ${host} stays, and your other devices keep it.`].filter(Boolean).join(' ');
}
