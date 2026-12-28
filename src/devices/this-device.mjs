import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { withLock, writePrivate } from '../shared-file.mjs';
import { deviceRoot } from './app-profiles.mjs';

export const doorPort = 4318;

// What is true of this computer rather than of one profile: its name, its accounts, what it lets other devices do and
// where they reach it. Every profile's service reads the same file.
export class ThisDevice {
  constructor(dataDir) {
    this.root = deviceRoot(dataDir);
    this.path = join(this.root, 'device.json');
  }
  get data() { try { return JSON.parse(readFileSync(this.path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; return {}; } }
  update(change) {
    withLock(this.path, () => writePrivate(this.path, { ...this.data, ...change }));
  }
  get id() {
    if (!this.data.id) withLock(this.path, () => { if (!this.data.id) writePrivate(this.path, { ...this.data, id: randomUUID() }); });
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
