#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { writePrivate } from '../src/devices/this-device.mjs';
import { downloadRelease } from '../src/updates/download.mjs';
import { Installation } from '../src/updates/installation.mjs';
import { channels, latestRelease } from '../src/updates/releases.mjs';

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

async function main() {
  const { values } = parseArgs({ options: { server: { type: 'boolean' }, dir: { type: 'string' }, channel: { type: 'string', default: 'preview' }, 'no-launcher': { type: 'boolean' } } });
  if (!channels.includes(values.channel)) throw new Error('Choose --channel stable or --channel preview.');
  const kind = values.server ? 'host' : 'app', installation = new Installation(resolve(values.dir ?? join(homedir(), '.local/share', kind === 'host' ? 'dispatch-server' : 'dispatch-app')));
  if (existsSync(installation.path('install.json')) && installation.kind !== kind) throw new Error(`${installation.base} holds another kind of dispatch. Choose another folder with --dir.`);
  const release = await latestRelease(values.channel);
  if (!release) throw new Error(`There is no ${values.channel} version yet.`);
  mkdirSync(installation.base, { recursive: true, mode: 0o700 });
  await downloadRelease(installation, release, { kind });
  writePrivate(installation.path('install.json'), { kind });
  // A later run only repairs: moving to a newer version is the running dispatch's own work, which backs up first.
  if (!existsSync(installation.path('current'))) installation.use(release.build);
  if (kind === 'app' && !values['no-launcher']) addLauncher(installation);
  const { version, build } = JSON.parse(readFileSync(installation.path('current', 'release.json'), 'utf8'));
  console.log(`dispatch ${version} (${values.channel} ${build}) is installed in ${installation.base}.`);
  console.log(kind === 'app' ? 'Open dispatch from your app launcher.' : `Start it with:\n  ${installation.path('current', 'node')} ${installation.path('current', 'bin/launch.mjs')} host --origin https://your-private-host`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
