import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { InputError } from '../engine.mjs';
import { appProfiles } from './app-profiles.mjs';
import { addProfile, freeName, primaryId, profileDirectory, readCatalog, renameProfile, saveCatalog } from './catalog.mjs';
import { writePrivate } from '../shared-file.mjs';

const untouched = ({ sync, engine }) => !sync.active && !engine.runs.length && !engine.store.state.setupCompletedAt && !engine.store.state.projects?.length;

// Only a new install asks how to begin: not a second profile, and not a device that is already connected to another.
export const firstStart = ({ sync, engine, servers }) => !sync.active && !servers.list().length && appProfiles(engine.dataDir).length === 1;

// The profile on this screen gets the name typed during setup. One kept on another device keeps the name it has there.
export function nameProfile({ sync, engine, device }, { name }) {
  const current = appProfiles(engine.dataDir).find(profile => profile.current);
  if (sync.config || !current) throw new InputError('This profile is kept on another device. Rename it there.', 409);
  try { saveCatalog(device.root, renameProfile(readCatalog(device.root), current.id, name)); } catch (error) { throw new InputError(error.message); }
  return { name: name.trim() };
}

// The first profile of a new install is still empty, so it becomes the one being opened instead of staying behind unused.
function becomeIt({ sync, engine, device }, origin, { id, name }) {
  const catalog = readCatalog(device.root), current = appProfiles(engine.dataDir).find(profile => profile.current), others = { ...catalog, profiles: catalog.profiles.filter(profile => profile.id !== current.id) }, called = freeName(others, name);
  saveCatalog(device.root, renameProfile(catalog, current.id, called));
  sync.begin({ origin, profile: id });
  return { id: current.id, name: called };
}

function addCopy({ device }, server, { id, name }) {
  const added = addProfile(readCatalog(device.root), { name: freeName(readCatalog(device.root), name) }), folder = profileDirectory(device.root, added.profile);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writePrivate(join(folder, 'sync.json'), { origin: server.origin, profile: id, deviceId: server.id, name: server.name, since: 0 });
  saveCatalog(device.root, added.catalog);
  return added.profile;
}

// Gives the id of the profile on this computer: one kept here, a copy that already exists, or a new copy.
export function openProfile(devices, { origin, id }) {
  const profiles = appProfiles(devices.engine.dataDir), known = profiles.find(profile => origin ? profile.keptOn === origin && profile.remote === id : profile.id === id);
  if (known) return { id: known.id, name: known.name };
  const server = origin && devices.servers.find(origin), offered = server && devices.servers.overview().find(item => item.origin === origin).profiles.find(profile => profile.id === id);
  if (!offered) throw new InputError('This device does not let you open that profile.', 404);
  return untouched(devices) ? becomeIt(devices, origin, offered) : addCopy(devices, server, offered);
}

// A server starts with a profile of its own beside the service that answers the door, so every profile on it can move.
export function firstServerProfile(root) {
  if (existsSync(join(root, 'profiles.json')) || existsSync(join(root, 'workspace.sqlite'))) return;
  const hidden = { profiles: [{ id: primaryId, name: 'This device', hidden: true }], current: primaryId }, { catalog, profile } = addProfile(hidden, { name: 'Personal' });
  saveCatalog(root, { ...catalog, current: profile.id });
}
