import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// The pictures are public, so nothing of the person recording them may show: no accounts, folders or signed-in CLIs.
const browsers = process.platform === 'darwin' ? 'Library/Caches' : '.cache', home = mkdtempSync(join(tmpdir(), 'dispatch-readme-home-'));
mkdirSync(join(home, browsers), { recursive: true });
symlinkSync(join(homedir(), browsers, 'ms-playwright'), join(home, browsers, 'ms-playwright'));
process.env.HOME = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
