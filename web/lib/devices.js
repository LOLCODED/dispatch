import { openDevice, showProfile } from '@/lib/shell.mjs';
import { api, useWorkspace } from '@/lib/workspace';

export const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
export const profileMeaning = 'A profile is what you are working on: its chats, projects, widgets, Home and workflows.';
export const deviceMeaning = 'A device is any computer running dispatch. A chat runs on one of them, with the agent sign-ins that device has.';
export const permissionText = {
  read: ['Read chats', 'Its agents can look up what was said in chats and CLI sessions here, in every profile kept on it, and how background jobs are going. Nothing more.'],
  run: ['Run chats here', 'Uses this device’s agent sign-ins, within the limit set on it.'],
  manage: ['Manage this device', 'Open its own screen, change its settings and approve devices. Treat it like full access.'],
};
export const runLimits = { off: 'Off', worktrees: 'In separate worktrees', home: 'In its home folder', full: 'With full access' };

// Opens a profile kept on this computer (no origin) or on a connected device.
export async function openProfile(origin, id) {
  showProfile((await api('/api/devices/open', { origin, id })).id);
}
// Takes an address with or without https://, or a whole one-time link, which carries its code after the #.
export function readAddress(text) {
  const typed = text.trim(), full = /^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`;
  try {
    const url = new URL(full), code = new URLSearchParams(url.hash.slice(1)).get('code');
    return { origin: code || !url.hash && url.pathname === '/' ? url.origin : typed, ...(code && { code }) };
  } catch { return { origin: typed }; }
}
export const hostOf = origin => new URL(origin).host;
export const readyProviders = device => (device.providers ?? []).filter(provider => provider.ready).map(provider => provider.name);
export const connectionOn = (server, id) => server.connections?.find(connection => connection.id === id);
export const runsChats = server => server.access.includes('run') && server.runs !== 'off' && !server.revoked;
export const manages = server => server.access.includes('manage');
export const switchConnection = (origin, id, on) => api('/api/devices/connection', { origin, id, on });
const connectionStates = { off: 'Off', missing: 'Not installed', login: 'Not signed in', ready: 'Connected', check: 'Needs attention' };
export function connectionText(server, connection, added = false) {
  if (!connection) return !server.online ? 'Offline' : added ? 'Not added' : 'Update dispatch there';
  return connectionStates[connection.state] ?? 'Off';
}
// That device's own screen, on its first page or a named one.
export const openScreen = async ({ origin, name }, show) => openDevice(origin, (await api('/api/devices/screen', { origin, show })).url, name);
export const accountText = device => [readyProviders(device).join(', ') || 'No agent signed in', device.account].filter(Boolean).join(' · ');

export function lastSeen(at) {
  if (!at) return 'Not seen yet';
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 2) return 'Seen just now';
  if (minutes < 90) return `Last seen ${minutes} minutes ago`;
  return minutes < 48 * 60 ? `Last seen ${Math.round(minutes / 60)} hours ago` : `Last seen ${Math.round(minutes / 1440)} days ago`;
}

// Repositories this computer has no copy of, with the devices that can run a chat about them.
function awayRepositories({ repositories = [] }, made, self, usable) {
  const here = new Set(Object.values(self.repositories ?? {}));
  const known = repositories.map(item => ({ ...item, made: made.find(row => row.remote === item.remote && item.origins.includes(row.origin))?.id }));
  const alone = made.filter(({ id }) => !known.some(item => item.made === id)).map(({ id, name, remote, origin }) => ({ id, name, remote, origins: [origin] }));
  return [...known, ...alone].filter(item => !here.has(item.remote)).map(item => ({ ...item, origins: item.origins.filter(origin => usable.some(server => server.origin === origin)) })).filter(item => item.origins.length);
}
// One that was made on another device keeps its first id after the profile lists it too.
export const awayItem = (away, id) => away.find(item => item.id === id || item.made === id);

export function useDevices() {
  const { state } = useWorkspace(), { self = {}, nearby = [], servers = [], chats = [], copies = [], made = [], profiles = [], joining = null, server = null, asks = [], updating = [] } = state.devices ?? {};
  const shared = state.shared ?? {}, usable = servers.filter(runsChats);
  return { self, nearby, servers, chats, copies, made, profiles, joining, server, asks, updating, shared, usable, away: awayRepositories(shared, made, self, usable) };
}

// What to call the device this page belongs to. Seen from another one, "this computer" would be the wrong one.
export function useHere() {
  const { self = {}, server } = useWorkspace().state.devices ?? {}, away = Boolean(server);
  return { away, name: away ? server.name : 'This computer', said: away ? server.name : 'this computer', staysOn: Boolean(self.staysOn) };
}

// A device that already delivers each of these repositories through a working connection does not need another one for that.
const deliversWithout = (server, id, remotes) => remotes.length > 0 && remotes.every(remote => { const used = server.deliveries?.[remote]; return used && used !== id && connectionOn(server, used)?.state === 'ready'; });
export const missingOn = (self, server, remotes = []) => (self.connections ?? []).filter(({ id, on, delivers }) => {
  const there = connectionOn(server, id);
  return on && there && there.state !== 'ready' && !(delivers && deliversWithout(server, id, remotes));
});

// A new chat runs where the profile is kept, because everything in it is there and keeps going. A repository that only this
// computer can reach, or a server that is off, leaves it here.
export function usualDevice({ shared, usable, self, away }, projectId) {
  const placed = away.find(item => item.id === projectId);
  if (placed) return placed.origins[0];
  const home = usable.find(server => server.origin === shared.origin && server.online && server.staysOn);
  return home && (!projectId || projectId === 'auto' || self.repositories?.[projectId]) ? home.origin : '';
}

// The server a turn ran on, if this computer may still run chats there.
export function serverOf(device, { shared, usable }) {
  const origin = device === 'server' ? shared.origin : device?.startsWith('server:') ? device.slice(7) : null;
  return usable.find(server => server.origin === origin)?.origin ?? '';
}
