import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { cloneFrom, newestCommit } from '../devices/repositories.mjs';
import { InputError } from '../engine.mjs';
import { git } from '../local-tools.mjs';
import { connectorEntry } from './plugins.mjs';

const kept = 2, commitShape = /^[a-f0-9]{40,64}$/, unfinished = '.new-';

function refuseMissingPackages(folder) {
  let manifest = {};
  try { manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')); } catch { return; }
  if (Object.keys(manifest.dependencies ?? {}).length && !existsSync(join(folder, 'node_modules'))) throw new InputError('This plugin needs packages that dispatch does not install. Install them in a folder of your own and add that folder in Integrations.', 409);
}

// Plugins dispatch fetched itself. Every version has its own folder, because Node keeps the files of a loaded one until it restarts.
export class InstalledPlugins {
  constructor(root) { this.root = join(root, 'plugins'); }
  owns(path) { return path.startsWith(this.root + sep); }
  commitOf(path) { return this.owns(path) ? path.split(sep).at(-1) : null; }

  async fetch(key, place) {
    const home = join(this.root, key), partial = join(home, `${unfinished}${randomUUID()}`);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    try {
      await cloneFrom(place, partial);
      const commit = await git(partial, ['rev-parse', 'HEAD']), folder = join(home, commit);
      if (!commitShape.test(commit)) throw new InputError('This repository has no commit yet.', 409);
      await connectorEntry(partial).catch(() => { throw new InputError('This repository is not a dispatch plugin.', 409); });
      refuseMissingPackages(partial);
      if (existsSync(folder)) rmSync(partial, { recursive: true, force: true }); else renameSync(partial, folder);
      return folder;
    } catch (error) { rmSync(partial, { recursive: true, force: true }); throw error; }
  }

  // The version before stays, for a profile on this device that still runs it.
  tidy(folder) {
    const home = dirname(folder), age = name => statSync(join(home, name)).mtimeMs;
    const older = readdirSync(home).filter(name => commitShape.test(name) && join(home, name) !== folder).sort((a, b) => age(b) - age(a));
    for (const name of older.slice(kept - 1)) rmSync(join(home, name), { recursive: true, force: true });
  }
}

const lookAgainMs = 15 * 60_000;
// Asks Git for the newest version in the background, so a slow or missing host never holds up the page.
export class NewestVersions {
  known = new Map();
  constructor(look = newestCommit) { this.look = look; }
  of(remote, place) {
    const found = this.known.get(remote);
    if (!found || Date.now() - found.at > lookAgainMs) this.ask(remote, place, found?.commit ?? null);
    return this.known.get(remote).commit;
  }
  ask(remote, place, before) {
    this.known.set(remote, { commit: before, at: Date.now() });
    return this.look(place).then(commit => this.known.set(remote, { commit, at: Date.now() }), () => {});
  }
  set(remote, commit) { this.known.set(remote, { commit, at: Date.now() }); }
}
