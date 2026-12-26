import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const root = join(import.meta.dirname, '../..'), platform = 'linux-x64', target = 'x86_64-unknown-linux-musl';
const included = ['bin', 'src', 'scripts', 'desktop/linux', 'desktop/sources', 'docs/assets/dispatch-logo.svg', 'web/lib', 'dist/client', 'dist/linux', 'node_modules/playwright', 'node_modules/playwright-core', 'package.json', 'LICENSE', 'README.md'];
const left = /^(?:src\/connectors\/[^/]+\/test|scripts\/(?:release|ci|readme-demo)|dist\/linux\/(?:node-path|.*\.desktop))(?:\/|$)/;
export const versions = { electron: JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version, node: process.versions.node };

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0]} failed. ${result.error?.message ?? result.stderr ?? ''}`);
  return result.stdout;
}

const pack = (parent, folder, file) => run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-czf', file, '-C', parent, folder]);
function describe(folder, file) {
  const bytes = readFileSync(join(folder, file));
  return { file, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
}

// The app without Electron and Node, which change rarely and are downloaded apart.
export function packApp(output, build, change = () => {}) {
  const stage = join(output, 'stage'), folder = join(stage, 'dispatch'), file = `dispatch-${build}-${platform}.tar.gz`;
  rmSync(stage, { recursive: true, force: true });
  for (const path of included) cpSync(join(root, path), join(folder, path), { recursive: true, filter: source => !left.test(relative(root, source)) });
  mkdirSync(join(folder, 'dist/linux'), { recursive: true });
  cpSync(join(root, `.dispatch-build/target/${target}/release/dispatch-terminal`), join(folder, 'dist/linux/dispatch-terminal'));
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

export async function officialNode() {
  const folder = `https://nodejs.org/dist/v${versions.node}`, name = `node-v${versions.node}-${platform}.tar.gz`;
  const sums = await (await fetch(`${folder}/SHASUMS256.txt`)).text(), sha256 = sums.split('\n').find(line => line.endsWith(`  ${name}`))?.slice(0, 64), size = Number((await fetch(`${folder}/${name}`, { method: 'HEAD' })).headers.get('content-length'));
  if (!sha256 || !size) throw new Error(`nodejs.org has no ${name}.`);
  return { url: `${folder}/${name}`, sha256, size, version: versions.node };
}

export function signRelease(output, manifest, privateKey) {
  const bytes = Buffer.from(JSON.stringify(manifest)), key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  const release = { manifest: bytes.toString('base64'), signature: sign(null, bytes, key).toString('base64') };
  writeFileSync(join(output, 'release.json'), JSON.stringify(release));
  return release;
}
export const emptyFolder = folder => { rmSync(folder, { recursive: true, force: true }); mkdirSync(folder, { recursive: true }); return folder; };
