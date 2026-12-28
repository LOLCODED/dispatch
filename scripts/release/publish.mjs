import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, run } from './package.mjs';

// Puts the built release on GitHub. release.json goes last, so nobody is offered a version whose files are not there yet.
const folder = join(root, '.dispatch-release'), manifest = JSON.parse(Buffer.from(JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')).manifest, 'base64')), appsKept = 3;
const tag = manifest.channel === 'preview' ? 'preview' : `v${manifest.version}`, gh = (...args) => run('gh', args);
const assets = () => JSON.parse(gh('release', 'view', tag, '--json', 'assets')).assets.map(({ name }) => name);

function ensureRelease() {
  try { return assets(); } catch { /* This is the first one. */ }
  const about = manifest.channel === 'preview' ? ['--prerelease', '--title', 'Preview', '--notes', 'The newest dispatch, rebuilt after every change that passes its checks. dispatch updates itself from here when it is set to Preview.'] : ['--latest=false', '--title', `dispatch ${manifest.version}`, '--notes', manifest.news.slice(0, 20).map(({ title }) => `- ${title}`).join('\n'), '--verify-tag'];
  gh('release', 'create', tag, ...(manifest.channel === 'preview' ? ['--target', manifest.commit] : []), ...about);
  return [];
}

const there = ensureRelease(), files = readdirSync(folder).filter(name => name !== 'release.json' && !(name.startsWith('electron-') && there.includes(name)));
gh('release', 'upload', tag, '--clobber', ...files.map(name => join(folder, name)));
gh('release', 'upload', tag, '--clobber', join(folder, 'release.json'));
if (manifest.channel === 'stable') gh('release', 'edit', tag, '--latest');
const buildIn = name => Number(/^dispatch-(\d+)-/.exec(name)?.[1] ?? 0);
const packages = assets().filter(buildIn), kept = [...new Set(packages.map(buildIn))].sort((a, b) => b - a).slice(0, appsKept);
for (const name of packages.filter(name => !kept.includes(buildIn(name)))) gh('release', 'delete-asset', tag, name, '--yes');
console.log(`${manifest.channel} ${manifest.version}, build ${manifest.build}, is out.`);
