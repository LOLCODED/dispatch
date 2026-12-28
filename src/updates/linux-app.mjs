import { spawn, spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const openMs = 15_000, stepMs = 150;
const share = () => process.env.XDG_DATA_HOME || join(homedir(), '.local/share');
const iconPath = () => join(share(), 'icons/hicolor/256x256/apps/dispatch-desktop.png');
const entryPath = () => join(share(), 'applications/dispatch-desktop.desktop');

// Quoting per the Desktop Entry specification.
const quoted = value => `"${value.replace(/(["\`$\\])/g, '\\\\$1').replaceAll('%', '%%')}"`;
const commandOf = current => [join(current, 'electron'), join(current, 'desktop/linux')];

export function addLauncher(current) {
  const entry = entryPath(), next = `${entry}.new`;
  for (const file of [iconPath(), entry]) mkdirSync(dirname(file), { recursive: true });
  copyFileSync(join(current, 'dist/linux/icon.png'), iconPath());
  writeFileSync(next, ['[Desktop Entry]', 'Type=Application', 'Name=dispatch', 'Comment=Organize work with your coding agents', `Exec=${commandOf(current).map(quoted).join(' ')}`,
    'Icon=dispatch-desktop', 'Terminal=false', 'Categories=Development;', 'StartupWMClass=dispatch-desktop', ''].join('\n'));
  // KDE rereads its menu when the folder changes, which a file written in place does not do.
  renameSync(next, entry);
}

// A checkout can have its own entry under the same name, which is not this installation's to remove.
export function removeLauncher(current) {
  if (!existsSync(entryPath()) || !readFileSync(entryPath(), 'utf8').includes(quoted(commandOf(current)[0]))) return;
  for (const file of [entryPath(), iconPath()]) rmSync(file, { force: true });
}

export const hasScreen = () => Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

// Opened means that its window process is there and stays, not only that it was started.
export async function openLinuxApp(installation, isOpen) {
  const file = openSync(installation.path('open.log'), 'w', 0o600), [command, ...args] = commandOf(installation.path('current'));
  const app = spawn(command, args, { cwd: homedir(), detached: true, stdio: ['ignore', file, file] });
  closeSync(file);
  let ended = null;
  app.once('error', () => { ended = 1; });
  app.once('exit', code => { ended = code ?? 1; });
  app.unref();
  for (const end = Date.now() + openMs; Date.now() < end && ended === null && !isOpen(); await delay(stepMs));
  // One that finds dispatch already open shows it and leaves.
  const opened = ended === 0 || ended === null && isOpen();
  return { opened, missing: opened ? [] : missingLibraries(realpathSync(command)) };
}

// The browser engine opens this one while it runs and ends without a word when it is not there.
const quietLibrary = 'libX11-xcb.so.1';
const preloaded = { ...process.env, LD_PRELOAD: quietLibrary, LC_ALL: 'C' };

const named = 3;
export const libraryNames = missing => missing.length <= named + 1 ? missing.join(', ') : `${missing.slice(0, named).join(', ')} and ${missing.length - named} more libraries`;

export function missingLibraries(electron, look = () => spawnSync('ldd', [electron], { encoding: 'utf8', env: preloaded })) {
  const { stdout, stderr } = look(), listed = [...(stdout ?? '').matchAll(/^\s*(\S+) => not found/gm)].map(([, name]) => name);
  return [...new Set([...listed, ...(stderr?.includes(`'${quietLibrary}' from LD_PRELOAD cannot be preloaded`) ? [quietLibrary] : [])])];
}

const restriction = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
export const sandboxProfile = '/etc/apparmor.d/dispatch-desktop';
const placeIn = base => dirname(homedir()) === '/home' && base.startsWith(`${homedir()}/`) ? base.replace(homedir(), '@{HOME}') : base;

export const sandboxRule = base => `abi <abi/4.0>,
include <tunables/global>
profile dispatch-desktop "${placeIn(base)}/runtime/electron-*/electron" flags=(unconfined) {
  userns,
}
`;

export function sandboxBlocked(base, { setting = restriction, profile = sandboxProfile } = {}) {
  if (!existsSync(setting) || readFileSync(setting, 'utf8').trim() !== '1') return false;
  return !existsSync(profile) || !readFileSync(profile, 'utf8').includes(`"${placeIn(base)}/runtime/`);
}

export const existingSandboxRule = base => existsSync(sandboxProfile) && readFileSync(sandboxProfile, 'utf8').includes(`"${placeIn(base)}/runtime/`) ? sandboxProfile : null;

const asRoot = (...command) => spawnSync('sudo', command, { stdio: ['ignore', 'inherit', 'inherit'] }).status === 0;

export function allowSandbox(base) {
  const folder = mkdtempSync(join(tmpdir(), 'dispatch-')), file = join(folder, 'rule');
  try {
    writeFileSync(file, sandboxRule(base));
    return asRoot('install', '-m', '644', '-o', 'root', '-g', 'root', file, sandboxProfile) && asRoot('apparmor_parser', '-r', sandboxProfile);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

export const removeSandboxRule = () => asRoot('apparmor_parser', '-R', sandboxProfile) && asRoot('rm', sandboxProfile);
