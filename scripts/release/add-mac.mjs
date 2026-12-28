import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '../../src/updates/releases.mjs';
import { addMac, publishShell, shellName } from './mac-shell.mjs';
import { emptyFolder, root, run, signRelease } from './package.mjs';

// Keeps a shell that a Mac just built and tested, and adds the Mac app to the preview of this build. A newer preview is left alone.
const built = join(root, '.dispatch-mac'), folders = existsSync(built) ? readdirSync(built) : [], shell = ['', ...folders].find(name => existsSync(join(built, name, `${shellName()}.tar.gz`)));
const upload = file => run('gh', ['release', 'upload', 'preview', '--clobber', file]);

async function add() {
  publishShell(join(built, shell), process.env.RELEASE_KEY);
  const folder = emptyFolder(join(root, '.dispatch-release')), build = Number(run('git', ['rev-list', '--count', 'HEAD']).trim());
  run('gh', ['release', 'download', 'preview', '--pattern', 'release.json', '--dir', folder]);
  const released = JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')), manifest = readManifest(Buffer.from(released.manifest, 'base64'), released.signature);
  if (manifest.build !== build) return `Preview ${manifest.build} is out, so build ${build} was not added.`;
  const macs = await addMac(folder, build), release = signRelease(folder, { ...manifest, platforms: { ...manifest.platforms, ...macs } }, process.env.RELEASE_KEY);
  readManifest(Buffer.from(release.manifest, 'base64'), release.signature);
  for (const file of [macs['darwin-arm64'].app.file, 'release.json']) upload(join(folder, file));
  return `Preview ${build} is out for Macs too.`;
}

if (['', ...folders].some(name => existsSync(join(built, name, 'failed')))) throw new Error('A Mac built this shell and its test failed.');
console.log(shell !== undefined ? await add() : 'GitHub had no free Mac. The next push tries again, or run the Mac job of this one once more.');
