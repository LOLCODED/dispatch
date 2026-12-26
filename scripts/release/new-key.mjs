import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Makes the key that signs downloads. The private half goes straight to GitHub's secrets: it is never printed or saved here.
const file = join(import.meta.dirname, '../../src/updates/release-key.mjs'), source = readFileSync(file, 'utf8'), empty = "releaseKey = ''";
if (!source.includes(empty)) throw new Error('There is a key already. Installed copies only accept that one, so replacing it would cut them off from updates.');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const { status, error } = spawnSync('gh', ['secret', 'set', 'RELEASE_KEY', '--repo', 'LOLCODED/dispatch'], { input: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), stdio: ['pipe', 'inherit', 'inherit'] });
if (error || status !== 0) throw new Error('GitHub did not take the key, so nothing was changed. Sign gh in as the owner of the repository, then run this again.');
writeFileSync(file, source.replace(empty, `releaseKey = '${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}'`));
console.log('The signing key is on GitHub, and its public half is in src/updates/release-key.mjs. Commit that file.');
