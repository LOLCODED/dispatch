import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '../../src/updates/releases.mjs';
import { addMac, takeShell } from './mac-shell.mjs';
import { emptyFolder, root, run, signRelease } from './package.mjs';

// Adds the Mac app to the preview of this build, once a Mac has built and tested its shell. A newer preview is left alone.
const upload = file => run('gh', ['release', 'upload', 'preview', '--clobber', file]);

async function add() {
  const folder = emptyFolder(join(root, '.dispatch-release')), build = Number(run('git', ['rev-list', '--count', 'HEAD']).trim());
  run('gh', ['release', 'download', 'preview', '--pattern', 'release.json', '--dir', folder]);
  const released = JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')), manifest = readManifest(Buffer.from(released.manifest, 'base64'), released.signature);
  if (manifest.build !== build) return `Preview ${manifest.build} is out, so build ${build} was not added.`;
  const macs = await addMac(folder, build), release = signRelease(folder, { ...manifest, platforms: { ...manifest.platforms, ...macs } }, process.env.RELEASE_KEY);
  readManifest(Buffer.from(release.manifest, 'base64'), release.signature);
  for (const file of [macs['darwin-arm64'].app.file, 'release.json']) upload(join(folder, file));
  return `Preview ${build} is out for Macs too.`;
}

console.log(takeShell(process.env.RELEASE_KEY) ? await add() : 'No Mac has built this shell yet. The next push asks for one again.');
