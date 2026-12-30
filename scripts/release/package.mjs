import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const root = join(import.meta.dirname, '../..'), target = 'x86_64-unknown-linux-musl';
export const mac = process.platform === 'darwin', macPlatform = 'darwin-arm64', platform = mac ? macPlatform : 'linux-x64';
const shells = { 'darwin-arm64': ['dist/Dispatch.app', 'dist/panel'], 'linux-x64': ['desktop/linux', 'dist/linux'] };
const included = ['bin', 'src', 'scripts', 'desktop/sources', 'docs/assets/dispatch-logo.svg', 'web/lib', 'dist/client', 'node_modules/playwright', 'node_modules/playwright-core', 'package.json', 'LICENSE', 'README.md'];
const left = /^(?:src\/connectors\/[^/]+\/test|scripts\/(?:release|ci|readme-demo)|dist\/linux\/(?:node-path|.*\.desktop))(?:\/|$)/;
export const versions = { electron: JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version, node: process.versions.node };

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0]} failed. ${result.error?.message ?? result.stderr ?? ''}`);
  return result.stdout;
}

const flags = mac ? ['--uid', '0', '--gid', '0'] : ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner'];
export const pack = (parent, folder, file) => run('tar', [...flags, '-czf', file, '-C', parent, folder], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
export function describe(folder, file) {
  const bytes = readFileSync(join(folder, file));
  return { file, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
}

// The installer gets the versions of the release it comes with.
export function installerFor(channel) {
  const script = readFileSync(join(root, 'deploy/install.sh'), 'utf8'), own = script.replace(/^channel=\w+$/m, `channel=${channel}`);
  if (!own.includes(`\nchannel=${channel}\n`)) throw new Error('deploy/install.sh does not say which channel it installs.');
  return own;
}

// The app without Electron and Node, which change rarely and are downloaded apart.
export function packApp(output, build, { name = platform, change = () => {} } = {}) {
  const stage = join(output, 'stage'), folder = join(stage, 'dispatch'), file = `dispatch-${build}-${name}.tar.gz`;
  rmSync(stage, { recursive: true, force: true });
  for (const path of [...included, ...shells[name]]) cpSync(join(root, path), join(folder, path), { recursive: true, filter: source => !left.test(relative(root, source)) });
  if (name === 'linux-x64') cpSync(join(root, `.dispatch-build/target/${target}/release/dispatch-terminal`), join(folder, 'dist/linux/dispatch-terminal'));
  change(folder);
  pack(stage, 'dispatch', join(output, file));
  rmSync(stage, { recursive: true, force: true });
  return describe(output, file);
}

// Named by its contents, so a later release with the same Electron finds it already there.
export function packElectron(output) {
  pack(join(root, 'node_modules/electron'), 'dist', join(output, 'electron.tar.gz'));
  const { sha256, size } = describe(output, 'electron.tar.gz'), file = `electron-${versions.electron}-${platform}-${sha256.slice(0, 12)}.tar.gz`;
  renameSync(join(output, 'electron.tar.gz'), join(output, file));
  return { file, sha256, size, version: versions.electron };
}

export async function officialNode(platform = 'linux-x64') {
  const folder = `https://nodejs.org/dist/v${versions.node}`, name = `node-v${versions.node}-${platform}.tar.gz`;
  const sums = await (await fetch(`${folder}/SHASUMS256.txt`)).text(), sha256 = sums.split('\n').find(line => line.endsWith(`  ${name}`))?.slice(0, 64), size = Number((await fetch(`${folder}/${name}`, { method: 'HEAD' })).headers.get('content-length'));
  if (!sha256 || !size) throw new Error(`nodejs.org has no ${name}.`);
  return { url: `${folder}/${name}`, sha256, size, version: versions.node };
}

export function signed(manifest, privateKey) {
  const bytes = Buffer.from(JSON.stringify(manifest)), key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  return { manifest: bytes.toString('base64'), signature: sign(null, bytes, key).toString('base64') };
}
export function signRelease(output, manifest, privateKey) {
  const release = signed(manifest, privateKey);
  writeFileSync(join(output, 'release.json'), JSON.stringify(release));
  return release;
}
export const emptyFolder = folder => { rmSync(folder, { recursive: true, force: true }); mkdirSync(folder, { recursive: true }); return folder; };
