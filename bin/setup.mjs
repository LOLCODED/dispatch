#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { writePrivate } from '../src/shared-file.mjs';
import { dataRoot } from '../src/devices/catalog.mjs';
import { runningEndpoint } from '../src/devices/local-services.mjs';
import { ask } from '../src/updates/ask.mjs';
import { downloadRelease } from '../src/updates/download.mjs';
import { Installation } from '../src/updates/installation.mjs';
import { addLauncher, allowSandbox, hasScreen, libraryNames, openLinuxApp, sandboxBlocked, sandboxProfile, sandboxRule } from '../src/updates/linux-app.mjs';
import { openApp, placeApp } from '../src/updates/mac-app.mjs';
import { channels, latestRelease } from '../src/updates/releases.mjs';
import { openedApp, uninstall } from '../src/updates/uninstall.mjs';

const mac = process.platform === 'darwin', guide = 'https://github.com/LOLCODED/dispatch/blob/main/docs/DESKTOP.md';
// The Mac app looks for its versions here, and has nobody to tell it about another place.
const folderFor = kind => (kind === 'app' && process.env.DISPATCH_APP_INSTALL) || join(homedir(), '.local/share', kind === 'host' ? 'dispatch-server' : 'dispatch-app');
const appData = () => mac ? process.env.DISPATCH_DESKTOP_DATA ?? join(homedir(), 'Library/Application Support/LOLCODED/Dispatch') : dataRoot();

async function offerSandbox({ base }) {
  if (!sandboxBlocked(base)) return true;
  console.log(`\nThis system blocks the sandbox that keeps web pages in dispatch apart from your files, so dispatch cannot open yet.\nThis rule in ${sandboxProfile} allows it for dispatch alone:\n\n${sandboxRule(base)}`);
  if (await ask('Add it now? This needs your password.') && allowSandbox(base)) return true;
  console.log(`dispatch will not open until the rule is there. Run this installer again, or add it yourself: ${guide}#ubuntu`);
  return false;
}

async function openOnLinux(installation) {
  if (!hasScreen()) return console.log('Open dispatch from your app launcher.');
  console.log('Opening dispatch…');
  const { opened, missing } = await openLinuxApp(installation, () => Boolean(openedApp(appData())));
  if (opened) return console.log('dispatch is open. Next time, start it from your app launcher.');
  console.log(missing.length ? `dispatch is installed but cannot open yet. This system lacks ${libraryNames(missing)}.\nThe packages to install are listed here: ${guide}#missing-libraries\nThen open dispatch from your app launcher.`
    : `dispatch did not open. What it said is in ${installation.path('open.log')}. Try it from your app launcher.`);
  process.exitCode = 1;
}

function openOnMac() {
  if (runningEndpoint(appData())) return console.log('Another dispatch is still running: quit it with Command-Q, then open this one from your Applications folder.');
  openApp();
  console.log('Opening dispatch…');
}

async function install(installation, { kind, channel, launcher, open }) {
  const release = await latestRelease(channel);
  if (!release) throw new Error(`There is no ${channel} version yet.`);
  mkdirSync(installation.base, { recursive: true, mode: 0o700 });
  await downloadRelease(installation, release, { kind });
  writePrivate(installation.path('install.json'), { kind });
  // A later run only repairs: moving to a newer version is the running dispatch's own work, which backs up first.
  if (!existsSync(installation.path('current'))) installation.use(release.build);
  const current = installation.path('current'), { version, build } = JSON.parse(readFileSync(join(current, 'release.json'), 'utf8'));
  const place = kind === 'app' && launcher ? mac ? placeApp(current) : addLauncher(current) : null;
  console.log(`dispatch ${version} (${channel} ${build}) is installed in ${place ?? installation.base}.`);
  if (kind === 'host') return console.log(`Start it with:\n  ${join(current, 'node')} ${join(current, 'bin/launch.mjs')} host --origin https://your-private-host`);
  if (!mac && launcher && !await offerSandbox(installation)) return;
  if (!launcher || !open) return console.log('Open dispatch when you are ready.');
  return mac ? openOnMac() : openOnLinux(installation);
}

async function main() {
  const { values } = parseArgs({ options: { server: { type: 'boolean' }, dir: { type: 'string' }, channel: { type: 'string', default: 'preview' }, 'no-launcher': { type: 'boolean' }, 'no-open': { type: 'boolean' }, uninstall: { type: 'boolean' }, yes: { type: 'boolean' } } });
  if (!channels.includes(values.channel)) throw new Error('Choose --channel stable or --channel preview.');
  const kind = values.server ? 'host' : 'app', installation = new Installation(resolve(values.dir ?? folderFor(kind))), installed = existsSync(installation.path('install.json'));
  if (mac && kind === 'app' && values.dir) throw new Error('On a Mac the app has a fixed folder. Leave out --dir.');
  if (installed && installation.kind !== kind) throw new Error(`${installation.base} holds another kind of dispatch. Choose another folder with --dir.`);
  if (!values.uninstall) return install(installation, { kind, channel: values.channel, launcher: !values['no-launcher'], open: !values['no-open'] });
  if (kind === 'host') throw new Error(`A server is started by your own service. Stop that, then delete ${installation.base}. Its data is in the folder you gave it with --data-dir.`);
  if (!installed) throw new Error(`dispatch is not installed in ${installation.base}.`);
  await uninstall(installation, { data: appData(), ask, yes: values.yes });
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
