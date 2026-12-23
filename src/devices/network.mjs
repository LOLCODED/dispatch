import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { runProcess } from '../process.mjs';

const macCli = '/Applications/Tailscale.app/Contents/MacOS/Tailscale', probeMs = 4000, mostPeers = 40;
const nameOf = peer => peer?.DNSName?.replace(/\.$/, '');

export async function tailscaleStatus(execute = runProcess) {
  const command = existsSync(macCli) ? macCli : 'tailscale';
  try {
    let text = '';
    const { exitCode } = await execute(command, ['status', '--json'], { cwd: process.cwd(), timeoutMs: 5000, onStdout: chunk => { text += chunk; } }), status = exitCode === 0 ? JSON.parse(text) : null;
    return status?.BackendState === 'Running' ? status : null;
  } catch { return null; }
}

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
