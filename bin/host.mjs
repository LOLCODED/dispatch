import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { root } from '../src/app-assets.mjs';
import { hostOrigin } from '../src/host-access.mjs';
import { startServer } from '../src/server.mjs';
import { installProvider, printLink, providerTable, setup } from './host-setup.mjs';

const usage = `npm run host -- start --origin https://your-private-host [--port 4318]
npm run host -- pair                       a one-time link and code; the first browser is guided through setup
npm run host -- setup                      the same setup in this terminal
npm run host -- providers                  which agents are installed and signed in
npm run host -- providers install <name>   install one with its own installer
npm run host -- devices
npm run host -- revoke <device-id>
Add --data-dir <path> to any command to select another environment.`;
const accessNames = { run: 'runs chats here', manage: 'manages this device' };

function start(values, dataDir) {
  const origin = hostOrigin(values.origin).origin;
  const resources = ['dist/linux', 'dist/Dispatch.app/Contents/Resources', '.dispatch-build/target/release'].map(folder => join(root, folder)).find(folder => existsSync(join(folder, 'dispatch-terminal'))) ?? '';
  if (!existsSync(join(resources, 'dispatch-terminal')) || !existsSync(join(root, 'dist/client/index.html')))
    throw new Error('Run npm run host:build before starting the host.');
  console.log(`Private HTTPS origin: ${origin}\nForward this origin to the loopback listener. No network routes are enabled automatically.\nThen run npm run host -- pair in another terminal, and open its link.`);
  return startServer({ dataDir, origin, resources, port: Number(values.port ?? 4318) });
}

function runningHost(dataDir) {
  const file = join(dataDir, 'desktop.json');
  if (!existsSync(file)) throw new Error('Start the host in this data directory first.');
  const { port, token, origin } = JSON.parse(readFileSync(file, 'utf8'));
  if (!origin || !Number.isInteger(port) || port < 1 || port > 65535 || !token) throw new Error('This is not a running host.');
  return async (route, data) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/host/${route}`, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error ?? 'Host request failed.');
    return result;
  };
}

const deviceRow = ({ id, name, access, profiles = [], seen, expires }) => ({ id, name, access: access === 'full' ? access : [...profiles.map(profile => `opens ${profile}`), ...access.map(item => accessNames[item]).filter(Boolean)].join(', '), seen: seen ? new Date(seen).toISOString() : 'never', expires: expires ? new Date(expires).toISOString() : 'until revoked' });

async function install(id) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try { if (!await installProvider(id, question => lines.question(question))) console.log('Nothing was installed.'); } finally { lines.close(); }
}

const commands = {
  setup: control => setup(control),
  pair: async control => printLink(await control('devices', { action: 'pair' })),
  devices: async control => console.table((await control('devices', { action: 'devices' })).map(deviceRow)),
  revoke: async (control, [id]) => { await control('devices', { action: 'revoke', id }); console.log('Device revoked.'); },
  providers: async (control, [action, id]) => action === 'install' ? install(id) : console.log(providerTable((await control('setup', { action: 'status' })).providers)),
};
const extraArguments = { revoke: [1], providers: [0, 2] };

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    origin: { type: 'string' }, port: { type: 'string' }, 'data-dir': { type: 'string' }, help: { type: 'boolean' },
  } });
  const [action, ...rest] = positionals;
  if (values.help || !action) return console.log(usage);
  const dataDir = resolve(values['data-dir'] ?? join(homedir(), '.dispatch-host'));
  if (!(extraArguments[action] ?? [0]).includes(rest.length)) throw new Error(usage);
  if (action === 'start') return start(values, dataDir);
  if (!Object.hasOwn(commands, action) || values.origin || values.port) throw new Error(usage);
  return commands[action](action === 'providers' && rest[0] === 'install' ? null : runningHost(dataDir), rest);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
