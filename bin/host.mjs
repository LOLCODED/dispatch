import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { root } from '../src/app-assets.mjs';
import { hostOrigin } from '../src/host-access.mjs';
import { startServer } from '../src/server.mjs';

const usage = `npm run host -- start --origin https://your-private-host [--port 4318]
npm run host -- pair
npm run host -- devices
npm run host -- revoke <device-id>
Add --data-dir <path> to any command to select another environment.`;

const accessNames = { profile: 'opens the stored profile', run: 'runs chats here', manage: 'manages devices' };

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    origin: { type: 'string' }, port: { type: 'string' }, 'data-dir': { type: 'string' }, help: { type: 'boolean' },
  } });
  const [action, id] = positionals;
  if (values.help || !action) return console.log(usage);
  if (positionals.length !== (action === 'revoke' ? 2 : 1)) throw new Error(usage);
  const dataDir = resolve(values['data-dir'] ?? join(homedir(), '.dispatch-host'));
  if (action === 'start') {
    const origin = hostOrigin(values.origin).origin;
    const resources = join(root, '.dispatch-build/target/release');
    if (!existsSync(join(resources, 'dispatch-terminal')) || !existsSync(join(root, 'dist/client/index.html')))
      throw new Error('Run npm run host:build before starting the host.');
    console.log('Private HTTPS origin: ' + origin + '\nForward this origin to the loopback listener. No network routes are enabled automatically.');
    return startServer({ dataDir, origin, resources, port: Number(values.port ?? 4318) });
  }
  if (!['pair','devices','revoke'].includes(action) || values.origin || values.port) throw new Error(usage);
  const file = join(dataDir, 'desktop.json');
  if (!existsSync(file)) throw new Error('Start the host in this data directory first.');
  const { port, token, origin } = JSON.parse(readFileSync(file, 'utf8'));
  if (!origin || !Number.isInteger(port) || port < 1 || port > 65535 || !token) throw new Error('This is not a running host.');
  const res = await fetch('http://127.0.0.1:' + port + '/api/host/devices', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ action, id }), redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error ?? 'Host request failed.');
  if (action === 'pair') console.log(`Open this link on the device you want to add, or enter the code at ${result.origin}\n${result.link}\nPairing code: ${result.code}\nValid once for 10 minutes. It gives full access, so use it only for your own device.`);
  if (action === 'devices') console.table(result.map(({ id, name, access, seen, expires }) => ({ id, name, access: access === 'full' ? access : access.map(item => accessNames[item]).join(', '), seen: seen ? new Date(seen).toISOString() : 'never', expires: expires ? new Date(expires).toISOString() : 'until revoked' })));
  if (action === 'revoke') console.log('Device revoked.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
