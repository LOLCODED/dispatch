import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const primaryId = '00000000-0000-4000-8000-000000000001';
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const dataRoot = (env = process.env) => env.DISPATCH_DESKTOP_DATA || join(env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'dispatch-desktop');
export const profileDirectory = (root, profile) => profile.id === primaryId ? root : join(root, 'Profiles', profile.id);
export const emptyCatalog = () => ({ profiles: [{ id: primaryId, name: 'Personal' }], current: primaryId });
export const localProfiles = catalog => catalog.profiles.filter(profile => !profile.origin && !profile.hidden);
export const selectedProfile = catalog => localProfiles(catalog).find(profile => profile.id === catalog.current) ?? localProfiles(catalog)[0];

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

// Swift writes ids in capitals, and other devices are given them as they are here.
export function readCatalog(root) {
  const path = join(root, 'profiles.json');
  if (!existsSync(path)) return emptyCatalog();
  const catalog = JSON.parse(readFileSync(path, 'utf8'));
  if (!validCatalog(catalog)) throw new Error('The profile list is damaged. Your saved work has not been changed.');
  return { ...catalog, current: catalog.current.toLowerCase(), profiles: catalog.profiles.map(profile => ({ ...profile, id: profile.id.toLowerCase() })) };
}

export function saveCatalog(root, catalog) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = join(root, 'profiles.json'), temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(catalog, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
}

function uniqueName(catalog, value, exceptId) {
  const name = typeof value === 'string' ? value.trim() : '';
  const taken = catalog.profiles.some(profile => profile.id !== exceptId && !profile.hidden && !profile.origin && profile.name.toLowerCase() === name.toLowerCase());
  if (!name || name.length > 50 || taken) throw new Error('Choose a unique profile name up to 50 characters.');
  return name;
}

export function addProfile(catalog, { name }) {
  const profile = { id: randomUUID(), name: uniqueName(catalog, name) };
  return { profile, catalog: { ...catalog, profiles: [...catalog.profiles, profile] } };
}

export function freeName(catalog, wanted) {
  const taken = new Set(localProfiles(catalog).map(profile => profile.name.toLowerCase())), base = (typeof wanted === 'string' && wanted.trim() || 'Profile').slice(0, 45);
  for (let suffix = 1; ; suffix++) { const name = suffix === 1 ? base : `${base} ${suffix}`; if (!taken.has(name.toLowerCase())) return name; }
}

export function renameProfile(catalog, id, name) {
  if (!localProfiles(catalog).some(profile => profile.id === id)) throw new Error('Reopen Profiles and try again.');
  const unique = uniqueName(catalog, name, id);
  return { ...catalog, profiles: catalog.profiles.map(profile => profile.id === id ? { ...profile, name: unique } : profile) };
}

// The first profile lives in the data folder itself, and older versions insist on finding it, so its entry stays, hidden.
export function dropProfile(catalog, id) {
  if (localProfiles(catalog).length < 2) throw new Error('This is your only profile. Add another one before deleting it.');
  const profiles = id === primaryId ? catalog.profiles.map(profile => profile.id === id ? { ...profile, hidden: true } : profile) : catalog.profiles.filter(profile => profile.id !== id);
  return { profiles, current: catalog.current === id ? localProfiles({ profiles })[0].id : catalog.current };
}

// A server's own screen keeps its sign-in under an entry with an address, as earlier versions did. It is never listed as a profile.
export function deviceScreen(catalog, { origin: address, name }) {
  const origin = serverOrigin(address);
  if (!origin) throw new Error('Enter an HTTPS address without a path, credentials or query.');
  const existing = catalog.profiles.find(profile => profile.origin && serverOrigin(profile.origin) === origin);
  if (existing) return { profile: existing, catalog };
  const profile = { id: randomUUID(), name: String(name || new URL(origin).host).slice(0, 50), origin };
  return { profile, catalog: { ...catalog, profiles: [...catalog.profiles, profile] } };
}

export const forgetScreen = (catalog, id) => ({ ...catalog, profiles: catalog.profiles.filter(profile => profile.id !== id || !profile.origin) });
