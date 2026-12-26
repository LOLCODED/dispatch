import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

// What a new version may rewrite in place. Everything else in the data folder is only ever added to.
const rewritten = /^[^/]+\.(?:sqlite|db)(?:-wal|-shm)?$|^[^/]+\.json$/;
const passing = new Set(['desktop.json', 'app.json']);

function stores(dataDir) {
  const folders = [dataDir, ...(existsSync(join(dataDir, 'Profiles')) ? readdirSync(join(dataDir, 'Profiles'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => join(dataDir, 'Profiles', name)) : [])];
  return folders.flatMap(folder => readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && rewritten.test(entry.name) && !passing.has(entry.name)).map(({ name }) => relative(dataDir, join(folder, name))));
}

function copyAll(files, from, to) {
  for (const file of files) {
    mkdirSync(dirname(join(to, file)), { recursive: true, mode: 0o700 });
    copyFileSync(join(from, file), join(to, file), constants.COPYFILE_FICLONE);
  }
}
const backUp = (dataDir, folder) => { mkdirSync(folder, { recursive: true, mode: 0o700 }); copyAll(stores(dataDir), dataDir, folder); };
function putBack(dataDir, folder) {
  for (const file of stores(dataDir)) rmSync(join(dataDir, file), { force: true });
  copyAll(stores(folder), folder, dataDir);
}

// Puts a downloaded version to use while nothing of dispatch runs. `start` resolves once that version answers. If it does
// not, the old version and its data come back. Being told to stop meanwhile is no failure: the next start goes on from here. Each step is written down first, so a power cut in between can be picked up.
export async function switchVersion(installation, { dataDir, start, stop, interrupted = () => false }) {
  let pending = installation.pending;
  const { from, to } = pending, say = (phase, extra) => { installation.status = { phase, from, to, at: Date.now(), ...extra }; };
  if (!pending.backup) {
    say('switching', { step: 'backup' });
    const backup = String(Date.now());
    backUp(dataDir, installation.path('backups', backup));
    installation.pending = pending = { ...pending, backup };
  }
  say('switching', { step: 'start' });
  try {
    installation.use(to);
    await start(to);
    installation.pending = null;
    say('done');
    installation.prune();
    return to;
  } catch (error) {
    if (interrupted()) return to;
    await stop();
    putBack(dataDir, installation.path('backups', pending.backup));
    installation.use(from);
    installation.pending = null;
    say('failed', { error: error.message });
    await start(from);
    return from;
  }
}
