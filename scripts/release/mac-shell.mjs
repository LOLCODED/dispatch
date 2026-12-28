import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSigned } from '../../src/updates/releases.mjs';
import { describe, emptyFolder, macPlatform, officialNode, pack, packApp, root, run, signed } from './package.mjs';

// The native part of the Mac app: its window, dictation and terminal helper. It rarely changes and is the only part that
// needs a Mac. So a Mac builds and tests it once, and every preview puts the rest around it on Linux.
const sources = ['desktop/*.swift', 'desktop/terminal', 'desktop/Info.plist', 'desktop/build.sh', 'docs/assets/dispatch-logo.svg'], bundle = join(root, 'dist/Dispatch.app'), looksBack = 10;
const gh = (...args) => run('gh', args);

export function shellName() {
  const hash = createHash('sha256').update(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version);
  for (const file of run('git', ['ls-files', '-z', '--', ...sources]).split('\0').filter(Boolean).sort()) hash.update(`\0${file}\0`).update(readFileSync(join(root, file)));
  return `mac-shell-${hash.digest('hex').slice(0, 16)}`;
}
export const packShell = folder => { const file = `${shellName()}.tar.gz`; pack(join(root, 'dist'), 'Dispatch.app', join(folder, file)); return file; };

// The preview may not exist yet, which is the same as having no shell.
function published() {
  try { return JSON.parse(gh('release', 'view', 'preview', '--json', 'assets')).assets.map(({ name }) => name); } catch { return []; }
}
export function takeShell(privateKey) {
  if (hasShell()) return true;
  let built = null;
  try { built = findBuilt(); } catch (error) { console.warn(`Could not look for a Mac build: ${error.message}`); }
  if (built) publishShell(built, privateKey);
  return Boolean(built);
}
export function hasShell() { const names = published(), name = shellName(); return names.includes(`${name}.json`) && names.includes(`${name}.tar.gz`); }

// What a Mac already built from these files and tested, on any branch of this repository. A fork could offer anything under
// the same name, so its files are never looked at.
export function findBuilt() {
  const folder = join(root, '.dispatch-mac'), file = `${shellName()}.tar.gz`, { artifacts } = JSON.parse(gh('api', `repos/{owner}/{repo}/actions/artifacts?name=mac-shell&per_page=${looksBack}`));
  const own = artifacts.filter(({ expired, workflow_run: from }) => !expired && from && from.repository_id === from.head_repository_id);
  for (const { workflow_run: from } of own) {
    gh('run', 'download', String(from.id), '--name', 'mac-shell', '--dir', emptyFolder(folder));
    if (existsSync(join(folder, file))) return folder;
  }
  return null;
}

// The signature goes last, so a shell without one is only half there.
export function publishShell(folder, privateKey) {
  const name = shellName(), file = `${name}.tar.gz`;
  writeFileSync(join(folder, `${name}.json`), JSON.stringify(signed({ shell: name, ...describe(folder, file) }, privateKey)));
  for (const asset of [file, `${name}.json`]) gh('release', 'upload', 'preview', '--clobber', join(folder, asset));
}

export function unpackShell(folder) {
  const name = shellName(), { manifest, signature } = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8')), wanted = readSigned(Buffer.from(manifest, 'base64'), signature), file = `${name}.tar.gz`, found = describe(folder, file);
  if (wanted.shell !== name || wanted.sha256 !== found.sha256) throw new Error(`${file} is not the one that was signed.`);
  rmSync(bundle, { recursive: true, force: true });
  mkdirSync(join(root, 'dist'), { recursive: true });
  run('tar', ['-xzf', join(folder, file), '-C', join(root, 'dist')]);
}

// The Mac download of a build, next to the others in `output`.
export async function addMac(output, build) {
  const folder = emptyFolder(join(root, '.dispatch-shell')), name = shellName(), panel = emptyFolder(join(root, 'dist/panel'));
  gh('release', 'download', 'preview', '--pattern', `${name}.*`, '--dir', folder);
  unpackShell(folder);
  for (const file of ['panel.js', 'panel.css']) copyFileSync(join(root, '.dispatch-build/panel', file), join(panel, file));
  const app = packApp(output, build, { name: macPlatform });
  return { [macPlatform]: { app, node: await officialNode(macPlatform) } };
}

if (process.argv[2] === 'plan') {
  const needed = !hasShell() && !findBuilt();
  if (process.env.GITHUB_OUTPUT && existsSync(process.env.GITHUB_OUTPUT)) appendFileSync(process.env.GITHUB_OUTPUT, `needed=${needed}\n`);
  console.log(needed ? `${shellName()} has to be built on a Mac.` : `${shellName()} is there, so no Mac is needed.`);
}
