import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '../../src/updates/releases.mjs';
import { addMac, takeShell } from './mac-shell.mjs';
import { emptyFolder, installerFor, officialNode, packApp, packElectron, platform, root, run, signRelease } from './package.mjs';

// Builds and signs one release from a finished desktop build. Without a Mac shell for these files, add-mac.mjs adds the Mac app later. Only what changes the app counts as news.
const channel = process.argv[2], output = join(root, '.dispatch-release'), privateKey = process.env.RELEASE_KEY, newsKept = 60;
if (!['stable', 'preview'].includes(channel)) throw new Error('Say which release to build: stable or preview.');
if (!privateKey) throw new Error('RELEASE_KEY is missing. Run npm run release:key first.');

const git = (...args) => run('git', args).trim(), build = Number(git('rev-list', '--count', 'HEAD'));
const news = git('log', '--first-parent', `-${newsKept}`, '--format=%H%x1f%s', '--', 'web', 'src', 'bin', 'desktop').split('\n').filter(Boolean).map(line => {
  const [commit, title] = line.split('\x1f');
  return { build: Number(git('rev-list', '--count', commit)), title: title.slice(0, 160) };
});
const version = JSON.parse(run('git', ['show', 'HEAD:package.json'])).version;

emptyFolder(output);
const [app, electron, node] = [packApp(output, build), packElectron(output), await officialNode()];
const macs = takeShell(privateKey) ? await addMac(output, build) : {};
if (channel === 'stable' && !macs['darwin-arm64']) throw new Error('No Mac has built this shell yet. Publish a preview first, then the stable release.');
const manifest = { build, version, channel, commit: git('rev-parse', 'HEAD'), date: git('log', '-1', '--format=%cI'), platforms: { [platform]: { app, electron, node }, ...macs }, news };
const release = signRelease(output, manifest, privateKey);
readManifest(Buffer.from(release.manifest, 'base64'), release.signature);
writeFileSync(join(output, 'install.sh'), installerFor(channel), { mode: 0o755 });
console.log(`Built ${channel} ${version}, build ${build}: ${(app.size / 1e6).toFixed(1)} MB for each update${macs['darwin-arm64'] ? ', with the Mac app' : ''}.`);
