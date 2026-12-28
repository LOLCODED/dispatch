#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { writePrivate } from '../src/shared-file.mjs';
import { runningEndpoint } from '../src/devices/local-services.mjs';
import { downloadRelease } from '../src/updates/download.mjs';
import { Installation } from '../src/updates/installation.mjs';
import { placeApp } from '../src/updates/mac-app.mjs';
import { channels, latestRelease } from '../src/updates/releases.mjs';

const mac = process.platform === 'darwin';
// The Mac app looks for its versions here, and has nobody to tell it about another place.
const folderFor = kind => (kind === 'app' && process.env.DISPATCH_APP_INSTALL) || join(homedir(), '.local/share', kind === 'host' ? 'dispatch-server' : 'dispatch-app');
const macData = () => process.env.DISPATCH_DESKTOP_DATA ?? join(homedir(), 'Library/Application Support/LOLCODED/Dispatch');

// Quoting per the Desktop Entry specification.
const quoted = value => `"${value.replace(/(["\`$\\])/g, '\\\\$1').replaceAll('%', '%%')}"`;

function addLauncher(installation) {
  const share = process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), icons = join(share, 'icons/hicolor/256x256/apps'), applications = join(share, 'applications'), current = installation.path('current');
  for (const folder of [icons, applications]) mkdirSync(folder, { recursive: true });
  copyFileSync(join(current, 'dist/linux/icon.png'), join(icons, 'dispatch-desktop.png'));
  // KDE rereads its menu when the folder changes, which a file written in place does not do.
  const entry = join(applications, 'dispatch-desktop.desktop'), next = `${entry}.new`;
  writeFileSync(next, ['[Desktop Entry]', 'Type=Application', 'Name=dispatch', 'Comment=Organize work with your coding agents', `Exec=${quoted(join(current, 'electron'))} ${quoted(join(current, 'desktop/linux'))}`,
    'Icon=dispatch-desktop', 'Terminal=false', 'Categories=Development;', 'StartupWMClass=dispatch-desktop', ''].join('\n'));
  renameSync(next, entry);
}

const sandboxSetting = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
const sandboxBlocked = () => existsSync(sandboxSetting) && readFileSync(sandboxSetting, 'utf8').trim() === '1';

async function main() {
  const { values } = parseArgs({ options: { server: { type: 'boolean' }, dir: { type: 'string' }, channel: { type: 'string', default: 'preview' }, 'no-launcher': { type: 'boolean' } } });
  if (!channels.includes(values.channel)) throw new Error('Choose --channel stable or --channel preview.');
  const kind = values.server ? 'host' : 'app', installation = new Installation(resolve(values.dir ?? folderFor(kind)));
  if (mac && kind === 'app' && values.dir) throw new Error('On a Mac the app has a fixed folder. Leave out --dir.');
  if (existsSync(installation.path('install.json')) && installation.kind !== kind) throw new Error(`${installation.base} holds another kind of dispatch. Choose another folder with --dir.`);
  const release = await latestRelease(values.channel);
  if (!release) throw new Error(`There is no ${values.channel} version yet.`);
  mkdirSync(installation.base, { recursive: true, mode: 0o700 });
  await downloadRelease(installation, release, { kind });
  writePrivate(installation.path('install.json'), { kind });
  // A later run only repairs: moving to a newer version is the running dispatch's own work, which backs up first.
  if (!existsSync(installation.path('current'))) installation.use(release.build);
  const place = kind === 'app' && !values['no-launcher'] ? mac ? placeApp(installation.path('current')) : addLauncher(installation) : null;
  const { version, build } = JSON.parse(readFileSync(installation.path('current', 'release.json'), 'utf8'));
  console.log(`dispatch ${version} (${values.channel} ${build}) is installed in ${installation.base}.`);
  if (place) return console.log(`Open it from ${place}.${runningEndpoint(macData()) ? ' Another dispatch is still running: quit it with Command-Q first.' : ''}`);
  console.log(kind === 'app' ? 'Open dispatch from your app launcher.' : `Start it with:\n  ${installation.path('current', 'node')} ${installation.path('current', 'bin/launch.mjs')} host --origin https://your-private-host`);
  if (kind === 'app' && !mac && sandboxBlocked()) console.log('This system blocks the sandbox the app needs, so it may not open yet. Allow it once:\n  https://github.com/LOLCODED/dispatch/blob/v2/docs/DESKTOP.md#ubuntu');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
