import { useWorkspace } from '@/lib/workspace';

export const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
export const profileMeaning = 'A profile is what you are working on: its chats, projects, widgets, Home and workflows.';
export const deviceMeaning = 'A device is where a chat runs, and whose agent sign-ins it uses.';
export const permissionText = {
  profile: ['Open the stored profile', 'Read and add to its chats, projects, widgets, Home and workflows.'],
  run: ['Run chats on this server', 'Uses this server’s agent sign-ins, within the limit set here.'],
  manage: ['Manage its devices', 'Approve, change and remove devices. Treat it like full access.'],
};
export const runLimits = { off: 'Off', worktrees: 'On · separate worktrees only', home: 'On · its home folder', full: 'On · full access' };

export const hostOf = origin => new URL(origin).host;
export const readyProviders = device => (device.providers ?? []).filter(provider => provider.ready).map(provider => provider.name);
export const accountText = device => [readyProviders(device).join(', ') || 'No agent signed in', device.account].filter(Boolean).join(' · ');

export function lastSeen(at) {
  if (!at) return 'Not seen yet';
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 2) return 'Seen just now';
  if (minutes < 90) return `Last seen ${minutes} minutes ago`;
  return minutes < 48 * 60 ? `Last seen ${Math.round(minutes / 60)} hours ago` : `Last seen ${Math.round(minutes / 1440)} days ago`;
}

export function useDevices() {
  const { state } = useWorkspace(), { servers = [], screens = [], chats = [], profiles = [], joining = null, suggestedName = '', server = null, asks = [] } = state.devices ?? {};
  return { servers, screens, chats, profiles, joining, suggestedName, server, asks, shared: state.shared ?? {}, usable: servers.filter(item => item.access.includes('run') && item.runs !== 'off' && !item.revoked) };
}

// The server a turn ran on, if this computer may still run chats there.
export function serverOf(device, { shared, usable }) {
  const origin = device === 'server' ? shared.origin : device?.startsWith('server:') ? device.slice(7) : null;
  return usable.find(server => server.origin === origin)?.origin ?? '';
}
