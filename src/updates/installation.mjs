import { existsSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { writePrivate } from '../devices/this-device.mjs';

const keptVersions = 2, keptBackups = 3;
const readJson = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };

// A copy that dispatch installed itself: each version in its own folder, with `current` pointing at the one in use.
// A checkout is never one, so its files are only ever changed with Git.
export class Installation {
  constructor(base) { this.base = base; }
  static of(root) {
    const folder = root.replace(/\/$/, ''), base = dirname(dirname(folder));
    return basename(dirname(folder)) === 'versions' && existsSync(join(base, 'install.json')) ? new Installation(base) : null;
  }
  path(...parts) { return join(this.base, ...parts); }
  get kind() { return readJson(this.path('install.json')).kind; }
  version(build) { return this.path('versions', String(build)); }
  release(build) { return readJson(join(this.version(build), 'release.json')); }
  get current() { return Number(basename(readlinkSync(this.path('current')))); }
  node(build) { return this.path('runtime', `node-${this.release(build).node}`, 'bin/node'); }
  electron(build) { return this.path('runtime', `electron-${this.release(build).electron}`, 'electron'); }

  use(build) {
    if (!this.release(build)) throw new Error(`Version ${build} is not installed.`);
    const next = this.path(`current.${process.pid}`);
    rmSync(next, { force: true });
    symlinkSync(join('versions', String(build)), next);
    renameSync(next, this.path('current'));
  }

  get pending() { return readJson(this.path('pending.json')); }
  set pending(value) { value ? writePrivate(this.path('pending.json'), value) : rmSync(this.path('pending.json'), { force: true }); }
  get status() { return readJson(this.path('status.json')) ?? { phase: 'idle' }; }
  set status(value) { writePrivate(this.path('status.json'), value); }

  // Keeps the version before this one, so going back never needs a download.
  prune() {
    const numbers = folder => existsSync(this.path(folder)) ? readdirSync(this.path(folder)).filter(name => /^\d+$/.test(name)).map(Number).sort((a, b) => b - a) : [];
    const keep = new Set([this.current, ...numbers('versions').filter(build => build < this.current).slice(0, keptVersions - 1)]);
    for (const build of numbers('versions')) if (!keep.has(build)) rmSync(this.version(build), { recursive: true, force: true });
    for (const at of numbers('backups').slice(keptBackups)) rmSync(this.path('backups', String(at)), { recursive: true, force: true });
    const used = new Set([...keep].flatMap(build => { const { node, electron } = this.release(build) ?? {}; return [`node-${node}`, `electron-${electron}`]; }));
    if (existsSync(this.path('runtime'))) for (const name of readdirSync(this.path('runtime'))) if (!used.has(name)) rmSync(this.path('runtime', name), { recursive: true, force: true });
  }
}
