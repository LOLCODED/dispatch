import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const primaryId = '00000000-0000-4000-8000-000000000001';
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const dataRoot = (env = process.env) => env.DISPATCH_DESKTOP_DATA || join(env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'dispatch-desktop');
export const profileDirectory = (root, profile) => profile.id === primaryId ? root : join(root, 'Profiles', profile.id);
export const emptyCatalog = () => ({ profiles: [{ id: primaryId, name: 'This PC' }], current: primaryId });
export const selectedProfile = catalog => catalog.profiles.find(profile => profile.id === catalog.current) ?? catalog.profiles[0];

export function serverOrigin(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  const bare = url.protocol === 'https:' && url.hostname && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/';
  return bare ? url.origin : null;
}

function validCatalog({ profiles, current } = {}) {
  return Array.isArray(profiles) && profiles[0]?.id === primaryId && !profiles[0].origin && typeof current === 'string' &&
    new Set(profiles.map(profile => profile.id)).size === profiles.length &&
    profiles.every(({ id, name, origin }) => uuid.test(id) && typeof name === 'string' && (!origin || serverOrigin(origin)));
}

export function readCatalog(root) {
  const path = join(root, 'profiles.json');
  if (!existsSync(path)) return emptyCatalog();
  const catalog = JSON.parse(readFileSync(path, 'utf8'));
  if (!validCatalog(catalog)) throw new Error('The profile list is damaged. Your saved work has not been changed.');
  return catalog;
}

export function saveCatalog(root, catalog) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = join(root, 'profiles.json'), temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(catalog, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
}

function uniqueName(catalog, value, exceptId) {
  const name = typeof value === 'string' ? value.trim() : '';
  const taken = catalog.profiles.some(profile => profile.id !== exceptId && profile.name.toLowerCase() === name.toLowerCase());
  if (!name || name.length > 50 || taken) throw new Error('Choose a unique profile name up to 50 characters.');
  return name;
}

export function addProfile(catalog, { name, address }) {
  const profile = { id: randomUUID(), name: uniqueName(catalog, name) };
  if (address !== undefined) {
    profile.origin = serverOrigin(address);
    if (!profile.origin) throw new Error('Enter an HTTPS address without a path, credentials or query.');
  }
  return { profile, catalog: { ...catalog, profiles: [...catalog.profiles, profile] } };
}

export function renameProfile(catalog, id, name) {
  const unique = uniqueName(catalog, name, id);
  return { ...catalog, profiles: catalog.profiles.map(profile => profile.id === id ? { ...profile, name: unique } : profile) };
}

export function forgetProfile(catalog, id) {
  if (!catalog.profiles.find(profile => profile.id === id)?.origin) throw new Error('Choose a server.');
  return { profiles: catalog.profiles.filter(profile => profile.id !== id), current: primaryId };
}
