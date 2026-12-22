import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), linux = [process.execPath, 'desktop/linux/build.mjs'];
const commands = {
  darwin: { build: ['bash', 'desktop/build.sh'], open: ['open', 'dist/Dispatch.app'] },
  linux: { build: linux, launcher: [...linux, '--launcher'], open: [join(root, 'node_modules/electron/dist/electron'), 'desktop/linux'] },
};

const step = process.argv[2]?.replace(/^--/, '') ?? 'build', command = commands[process.platform]?.[step];
if (!command) throw new Error(`No desktop ${step} step for ${process.platform}.`);
const { status, error } = spawnSync(command[0], command.slice(1), { cwd: root, stdio: 'inherit' });
if (error) throw error;
process.exitCode = status ?? 1;
