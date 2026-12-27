import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { runProcess } from '../process.mjs';

const macCli = '/Applications/Tailscale.app/Contents/MacOS/Tailscale', probeMs = 4000, mostPeers = 40;
const nameOf = peer => peer?.DNSName?.replace(/\.$/, '');

async function tailscale(args, execute) {
  try {
    let text = '';
    const { exitCode } = await execute(existsSync(macCli) ? macCli : 'tailscale', [...args, '--json'], { cwd: process.cwd(), timeoutMs: 5000, onStdout: chunk => { text += chunk; } });
    return exitCode === 0 ? JSON.parse(text) : null;
  } catch { return null; }
}
export async function tailscaleStatus(execute = runProcess) {
  const status = await tailscale(['status'], execute);
  return status?.BackendState === 'Running' ? status : null;
}
// Tailscale Funnel puts an address of the private network on the public internet.
export async function onPublicInternet(origin, execute = runProcess) {
  const { hostname, port } = new URL(origin), served = await tailscale(['serve', 'status'], execute), name = `${hostname}:${port || 443}`;
  return [served, ...Object.values(served?.Foreground ?? {})].some(config => config?.AllowFunnel?.[name] === true);
}
export const serveCommand = port => `${existsSync(macCli) ? macCli : 'tailscale'} serve --bg http://127.0.0.1:${port}`;
export const sudoFirst = command => process.platform === 'linux' ? `sudo ${command}` : command;

// Asks one address whether dispatch answers there. It says only its name, and nothing is sent but the question.
export async function whoami(origin, { send = fetch, timeoutMs = probeMs } = {}) {
  try {
    const response = await send(`${origin}/api/sync/whoami`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }), found = response.ok && await response.json();
    return typeof found?.id === 'string' && typeof found.name === 'string' ? { id: found.id, name: found.name.slice(0, 60), staysOn: found.staysOn === true, origin } : null;
  } catch { return null; }
}

export async function nearbyDevices(status, options) {
  const peers = Object.values(status?.Peer ?? {}).filter(peer => peer.Online && nameOf(peer)).slice(0, mostPeers);
  return (await Promise.all(peers.map(peer => whoami(`https://${nameOf(peer)}`, options)))).filter(Boolean);
}

// Computers that are on but give no answer: dispatch is missing there, closed, or not open to others.
export const silentComputers = (status, found) => Object.values(status?.Peer ?? {}).filter(peer => peer.Online && nameOf(peer) && ['linux', 'macOS', 'windows'].includes(peer.OS) && !found.some(({ origin }) => origin === `https://${nameOf(peer)}`)).map(peer => nameOf(peer).split('.')[0]).slice(0, mostPeers);

export const ownAddress = status => nameOf(status?.Self) ? `https://${nameOf(status.Self)}` : null;

export function portFree(port) {
  return new Promise(resolve => {
    const probe = createServer().once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}
export async function freePort(first) {
  for (let port = first; port < first + 50; port++) if (await portFree(port)) return port;
  return first;
}
