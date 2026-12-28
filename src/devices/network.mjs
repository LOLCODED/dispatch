import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { runProcess } from '../process.mjs';

const setUpLink = /https:\/\/login\.tailscale\.com\/\S+/, serveMs = 15_000;
const macCli = '/Applications/Tailscale.app/Contents/MacOS/Tailscale', probeMs = 4000, mostPeers = 40;
const nameOf = peer => peer?.DNSName?.replace(/\.$/, '');

const program = () => existsSync(macCli) ? macCli : 'tailscale';

async function tailscale(args, execute) {
  try {
    let text = '';
    const { exitCode } = await execute(program(), [...args, '--json'], { cwd: process.cwd(), timeoutMs: 5000, onStdout: chunk => { text += chunk; } });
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
// What Tailscale already does with this address, if anything.
export async function servedAt(origin, execute = runProcess) {
  const { hostname, port } = new URL(origin), at = port || '443', served = await tailscale(['serve', 'status'], execute);
  for (const config of [served, ...Object.values(served?.Foreground ?? {})]) {
    const root = config?.Web?.[`${hostname}:${at}`]?.Handlers, forward = config?.TCP?.[at]?.TCPForward;
    if (forward) return forward;
    if (root && Object.keys(root).length) return root['/']?.Proxy && Object.keys(root).length === 1 ? root['/'].Proxy : `the paths ${Object.keys(root).join(', ')}`;
  }
  return null;
}
export async function serve(port, execute = runProcess) {
  let text = '';
  const listen = chunk => { text += chunk; };
  const { exitCode } = await execute(program(), ['serve', '--bg', `http://127.0.0.1:${port}`], { cwd: process.cwd(), timeoutMs: serveMs, onStdout: listen, onStderr: listen }).catch(() => ({ exitCode: null }));
  return { done: exitCode === 0, link: exitCode === 0 ? null : setUpLink.exec(text)?.[0] ?? null };
}
export const serveCommand = port => `${program()} serve --bg http://127.0.0.1:${port}`;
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

// Tailscale's own packets pass its access rules, and pings through the tunnel do not. Neither reaches the firewall of the other computer.
async function answers(name, kind, execute) {
  try { return (await execute(program(), ['ping', `--${kind}`, '--c', '1', '--timeout', '2s', name], { cwd: process.cwd(), timeoutMs: 5000 })).exitCode === 0; } catch { return false; }
}
export async function blockedByRules(names, execute = runProcess) {
  const found = await Promise.all(names.map(async name => { const [there, allowed] = await Promise.all(['tsmp', 'icmp'].map(kind => answers(name, kind, execute))); return there && !allowed; }));
  return names.filter((_, index) => found[index]);
}
export const selfRule = '{"src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["tcp:443"]}';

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
