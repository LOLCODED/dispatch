import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serversPath } from './servers.mjs';

const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const primaryId = '00000000-0000-4000-8000-000000000001';

// The desktop app keeps its profile list beside the data this service uses. Entries with an address are servers someone
// opened as if they were profiles; they are devices, so they are listed apart. Nothing here writes to that list.
export function appProfiles(dataDir) {
  const root = dirname(serversPath(dataDir)), catalog = read(join(root, 'profiles.json'));
  if (!Array.isArray(catalog?.profiles)) return { profiles: [], screens: [] };
  const folder = id => id === primaryId ? root : join(root, 'Profiles', id);
  const own = catalog.profiles.filter(profile => !profile.origin && !profile.hidden).map(({ id, name }) => {
    const stored = existsSync(join(folder(id), 'sync.json')) ? read(join(folder(id), 'sync.json'))?.origin ?? null : null;
    return { id, name, current: folder(id) === dataDir, stored };
  });
  const screens = catalog.profiles.filter(profile => profile.origin).map(({ name, origin }) => ({ name, origin: String(origin).replace(/\/$/, '') }));
  return { profiles: own, screens };
}
