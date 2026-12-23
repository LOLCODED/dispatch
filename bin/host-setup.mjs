import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline/promises';
import { installableProviders, installerFor } from '../src/provider-setup.mjs';
import { qrCode } from '../src/qr.mjs';

const states = { missing: 'not installed', connect: 'installed, not turned on', login: 'installed, not signed in', ready: 'signed in', native: 'installed, signs in by itself', error: 'installed, but it did not answer' };
const signIn = { claude: 'claude auth login', codex: 'codex login --device-auth', cursor: 'cursor-agent login', opencode: 'opencode auth login', pi: 'pi' };
const limits = { 1: ['worktrees', 'In separate worktrees only'], 2: ['home', 'In this account’s home folder'], 3: ['full', 'With full access'], 4: ['off', 'Not now'] };

export const providerTable = providers => providers.map(({ id, name, state }) => `  ${id.padEnd(10)}${name.padEnd(16)}${states[state] ?? state}`).join('\n');

// Two rows of the code share one line of text, so it stays small enough for a terminal.
export function qrText(text) {
  const grid = qrCode(text), side = grid.length, dark = (x, y) => grid[y]?.[x] === true, lines = [];
  for (let y = -2; y < side + 2; y += 2) lines.push(Array.from({ length: side + 4 }, (_, x) => ' ▀▄█'[(dark(x - 2, y) ? 0 : 1) + (dark(x - 2, y + 1) ? 0 : 2)]).join(''));
  return lines.join('\n');
}

const yes = answer => /^y(es)?$/i.test(answer.trim());

export async function installProvider(id, ask) {
  if (!installableProviders.includes(id)) throw new Error(`Choose one of: ${installableProviders.join(', ')}.`);
  const { command, guide, folder } = installerFor(id);
  if (!command) throw new Error(`Install it by hand: ${guide}`);
  console.log(`This runs ${id}’s own installer as this account and writes to ${folder}:\n\n  ${command}\n\nMore about it: ${guide}`);
  if (!yes(await ask('Run it? [y/N] '))) return false;
  const [code] = await once(spawn('/bin/sh', ['-c', command], { stdio: 'inherit' }), 'exit');
  if (code !== 0) throw new Error('The installer did not finish. Its own message is above.');
  console.log(`Installed. Sign in yourself with: ${signIn[id]}`);
  return true;
}

async function chooseProviders(control, ask) {
  const { providers } = await control('setup', { action: 'status' });
  console.log(`\n1. Agents on this server\n${providerTable(providers)}`);
  const id = (await ask('Install one? Type its name, or press Enter to go on: ')).trim().toLowerCase();
  if (!id) return;
  if (await installProvider(id, ask).catch(error => { console.error(error.message); return false; })) await control('setup', { action: 'enable', id });
  return chooseProviders(control, ask);
}

async function chooseSettings(control, ask) {
  const { settings } = await control('setup', { action: 'status' }), set = (key, value) => control('setup', { action: 'set', key, value });
  const name = (await ask(`\n2. What is this server called? [${settings['devices.name']}] `)).trim(), account = (await ask(`   Whose accounts does it use, such as personal or work? [${settings['devices.account'] || 'skip'}] `)).trim();
  if (name) await set('devices.name', name);
  if (account) await set('devices.account', account);
  console.log(`\n3. May your own computers send chats here to run?\n${Object.entries(limits).map(([key, [, text]]) => `   ${key}. ${text}`).join('\n')}`);
  const chosen = limits[(await ask('   Choose 1 to 4 [4]: ')).trim() || 4]?.[0] ?? 'off';
  await set('devices.runs', chosen);
}

export function printLink({ link, code, origin }) {
  console.log(`\nIn the dispatch app, choose Settings, Devices, Connect a device, and enter ${origin} with this one-time code: ${code}\n\nOr open this link in a browser, or scan it.\n\n${link}\n\n${qrText(link)}\n\nEither works once, for 10 minutes, and gives full access. After that, approve other devices from this one. You will not need this terminal again.`);
}

export async function setup(control) {
  const lines = createInterface({ input: process.stdin, output: process.stdout }), ask = question => lines.question(question);
  try {
    await chooseProviders(control, ask);
    await chooseSettings(control, ask);
    console.log('\n4. Your first device');
    printLink(await control('devices', { action: 'pair', access: 'any' }));
  } finally { lines.close(); }
}
