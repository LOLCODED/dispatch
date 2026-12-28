import { readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '../../src/updates/releases.mjs';
import { describe, emptyFolder, macPlatforms, officialNode, packageName, root, run, signRelease } from './package.mjs';

// Adds the package a Mac built to the preview of the same build, and signs the list again. A newer preview is left alone.
const folder = emptyFolder(join(root, '.dispatch-release')), gh = (...args) => run('gh', args), [file] = readdirSync(join(root, '.dispatch-mac'));
gh('release', 'download', 'preview', '--pattern', 'release.json', '--dir', folder);
const released = JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')), manifest = readManifest(Buffer.from(released.manifest, 'base64'), released.signature);
if (file !== packageName(manifest.build, 'darwin')) console.log(`Preview ${manifest.build} is out, so ${file} was not added.`);
else {
  renameSync(join(root, '.dispatch-mac', file), join(folder, file));
  const app = describe(folder, file), macs = Object.fromEntries(await Promise.all(macPlatforms.map(async name => [name, { app, node: await officialNode(name) }])));
  const release = signRelease(folder, { ...manifest, platforms: { ...manifest.platforms, ...macs } }, process.env.RELEASE_KEY);
  readManifest(Buffer.from(release.manifest, 'base64'), release.signature);
  for (const name of [file, 'release.json']) gh('release', 'upload', 'preview', '--clobber', join(folder, name));
  console.log(`Preview ${manifest.build} is out for Macs too.`);
}
