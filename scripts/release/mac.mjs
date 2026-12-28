import { join } from 'node:path';
import { packShell } from './mac-shell.mjs';
import { emptyFolder, mac, root } from './package.mjs';

// The signing key never comes to the Mac: add-mac.mjs signs this file.
if (!mac) throw new Error('Run this on a Mac.');
console.log(`Built ${packShell(emptyFolder(join(root, '.dispatch-mac')))}.`);
