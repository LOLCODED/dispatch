import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const primaryId = '00000000-0000-4000-8000-000000000001';

// Every profile on this computer uses the same servers, so they are kept beside the profiles rather than in one.
export const serversPath = dataDir => join(basename(dirname(dataDir)) === 'Profiles' ? dirname(dirname(dataDir)) : dataDir, 'servers.json');

// The desktop app keeps its profile list beside the data this service uses. Entries with an address are servers someone
// opened as if they were profiles; they are devices, so they are listed apart. Nothing here writes to that list.
export function appProfiles(dataDir) {
  const root = dirname(serversPath(dataDir)), catalog = read(join(root, 'profiles.json'));
  if (!Array.isArray(catalog?.profiles)) return { profiles: [], screens: [] };
  const folder = id => id === primaryId ? root : join(root, 'Profiles', id);
  const names = new Map((read(join(root, 'servers.json')) ?? []).map(({ origin, server }) => [origin, server])), hostOf = origin => new URL(origin).host;
  const own = catalog.profiles.filter(profile => !profile.origin && !profile.hidden).map(({ id, name }) => {
    const stored = existsSync(join(folder(id), 'sync.json')) ? read(join(folder(id), 'sync.json'))?.origin ?? null : null;
    return { id, name, current: folder(id) === dataDir, stored, place: stored ? `On ${names.get(stored) || hostOf(stored)}` : 'Only on this computer' };
  });
  const screens = catalog.profiles.filter(profile => profile.origin).map(({ name, origin }) => ({ name, origin: String(origin).replace(/\/$/, '') }));
  return { profiles: own, screens };
}
