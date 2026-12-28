import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundleId = 'com.lolcoded.dispatch.v2', passedOn = ['DISPATCH_DESKTOP_DATA', 'DISPATCH_APP_INSTALL', 'DISPATCH_APPLICATIONS'];
export const bundleIn = folder => join(folder, 'dist/Dispatch.app');
export const resourcesIn = folder => join(bundleIn(folder), 'Contents/Resources');
export const placedApp = () => join(process.env.DISPATCH_APPLICATIONS ?? join(homedir(), 'Applications'), 'Dispatch.app');

const idOf = bundle => { try { return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)</.exec(readFileSync(join(bundle, 'Contents/Info.plist'), 'utf8'))?.[1]; } catch { return null; } };

// The Dock and Spotlight remember where an app is, so it stays in one place and only its contents change.
export function placeApp(folder) {
  const place = placedApp(), next = `${place}.new`, old = `${place}.old`;
  if (existsSync(place) && idOf(place) !== bundleId) throw new Error(`${place} is another app. Move it away first.`);
  mkdirSync(join(place, '..'), { recursive: true });
  for (const left of [next, old]) rmSync(left, { recursive: true, force: true });
  cpSync(bundleIn(folder), next, { recursive: true });
  if (existsSync(place)) renameSync(place, old);
  renameSync(next, place);
  rmSync(old, { recursive: true, force: true });
  return place;
}

export function removeApp() {
  if (idOf(placedApp()) === bundleId) rmSync(placedApp(), { recursive: true });
}

// Through `open`, so macOS counts permissions such as the microphone to dispatch and not to whatever started it.
export function openApp() {
  const env = passedOn.filter(name => process.env[name]).flatMap(name => ['--env', `${name}=${process.env[name]}`]);
  spawn('open', ['-n', ...env, placedApp()], { cwd: homedir(), detached: true, stdio: 'ignore' }).unref();
}
