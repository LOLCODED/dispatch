import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { deviceRoot } from './app-profiles.mjs';

export const doorPort = 4318;

export function writePrivate(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
}

// What is true of this computer rather than of one profile: its name, its accounts, what it lets other devices do and
// where they reach it. Every profile's service reads the same file.
export class ThisDevice {
  constructor(dataDir) {
    this.root = deviceRoot(dataDir);
    this.path = join(this.root, 'device.json');
  }
  get data() { try { return JSON.parse(readFileSync(this.path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; return {}; } }
  update(change) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    writePrivate(this.path, { ...this.data, ...change });
  }
  get id() {
    if (!this.data.id) this.update({ id: randomUUID() });
    return this.data.id;
  }
  get name() { return this.data.name || hostname().slice(0, 60) || 'This computer'; }
  get account() { return this.data.account ?? ''; }
  get runs() { return this.data.runs ?? 'off'; }
  get reachable() { return this.data.reach === 'on' && Boolean(this.data.address); }
  get address() { return this.data.address ?? null; }
  get port() { return this.data.port ?? doorPort; }
  // A server asks its owner once, in the first browser that opens it.
  get setUp() { return this.data.setUp === true; }
  get staysOn() { return this.data.staysOn === true; }
}
