import { join } from 'node:path';
import { emptyFolder, mac, packApp, root, run } from './package.mjs';

// The Mac half of a release. The signing key never comes here: add-mac.mjs adds this file to the signed list.
if (!mac) throw new Error('Run this on a Mac.');
const build = Number(run('git', ['rev-list', '--count', 'HEAD']).trim()), { file, size } = packApp(emptyFolder(join(root, '.dispatch-mac')), build);
console.log(`Built ${file}: ${(size / 1e6).toFixed(1)} MB.`);
