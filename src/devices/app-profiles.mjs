import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { localProfiles, profileDirectory, readCatalog } from './catalog.mjs';

const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const several = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;
const counted = about => [[about?.chats, 'chat'], [about?.projects, 'project'], [about?.widgets, 'widget'], [about?.workflows, 'workflow']].filter(([count]) => count).map(([count, one]) => several(count, one));

export const deviceRoot = dataDir => basename(dirname(dataDir)) === 'Profiles' ? dirname(dirname(dataDir)) : dataDir;
// Every profile on this computer uses the same devices, so they are kept beside the profiles rather than in one.
export const serversPath = dataDir => join(deviceRoot(dataDir), 'servers.json');
export const aboutPath = folder => join(folder, 'about.json');
export const contentsText = about => new Intl.ListFormat('en').format(counted(about)) || 'Nothing yet';

// Each profile's service writes down what is in it, so the others can be listed without starting them.
export function appProfiles(dataDir) {
  const root = deviceRoot(dataDir);
  return localProfiles(readCatalog(root)).map(profile => {
    const folder = profileDirectory(root, profile), config = read(join(folder, 'sync.json')), about = read(aboutPath(folder));
    return { id: profile.id, name: profile.name, current: folder === dataDir, keptOn: config?.origin ?? null, remote: config?.profile ?? null, detail: counted(about).slice(0, 2).join(' · ') || 'Nothing yet', contents: contentsText(about), empty: Boolean(about) && !counted(about).length };
  });
}

// What the profile switcher lists: the profiles kept here, then every device with the ones it lets this computer open.
export function switcherProfiles({ profiles, servers }) {
  const own = profiles.filter(profile => !profile.keptOn), listed = new Set(own);
  const remote = servers.flatMap(server => {
    const device = { name: server.name, online: server.online, staysOn: server.staysOn }, copies = profiles.filter(profile => profile.keptOn === server.origin);
    copies.forEach(copy => listed.add(copy));
    const rows = server.profiles.filter(profile => !copies.some(copy => copy.remote === profile.id)).map(({ id, name, detail }) => ({ id: `${server.origin}#${id}`, name, detail, device }));
    return [...copies.map(({ id, name, detail }) => ({ id, name, detail, device, open: true, manage: true })), ...rows];
  });
  const stranded = profiles.filter(profile => !listed.has(profile)).map(({ id, name, detail, keptOn }) => ({ id, name, detail, open: true, manage: true, device: { name: new URL(keptOn).host, online: false } }));
  return [...own.map(({ id, name, detail }) => ({ id, name, detail })), ...remote, ...stranded];
}
