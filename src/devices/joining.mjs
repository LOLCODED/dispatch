import { randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { hostOrigin } from '../host-access.mjs';
import { SyncRemote } from '../sync/remote.mjs';
import { deviceName, digest } from './grants.mjs';

const pollMs = 1000;

// Connecting this computer to another device: it shows a number, someone approves it there, and one connection then
// serves every use. Connecting copies nothing and runs nothing.
export class Joining {
  current = null;
  constructor({ device, servers, send, everyMs = pollMs }) { Object.assign(this, { device, servers, send, everyMs }); }

  async join({ origin, code, name, wants }) {
    const label = deviceName(name ?? this.device.name);
    if (!label) throw new InputError('Name this computer, up to 60 characters.');
    let address;
    try { address = hostOrigin(String(origin ?? '').trim()).origin; } catch (error) { throw new InputError(error.message); }
    if (address === this.device.address) throw new InputError('That is this computer.');
    const before = this.current?.origin === address ? this.current : null;
    if (await this.already(address)) return this.connected(address);
    if (!code) this.cancel();
    const token = randomBytes(32).toString('base64url'), target = { origin: address, name: label, token, wants };
    if (code) {
      const paired = await this.remote({ origin: address }).call('pair', { code: String(code).trim(), name: label, ...(before?.token && { instead: digest(before.token) }) });
      this.stop();
      return this.accepted({ ...target, ...paired });
    }
    const { number, expires, device, unattended = false } = await this.remote({ origin: address }).call('ask', { name: label, tokenDigest: digest(token), wants }).catch(error => { throw error.unsupported || error.revoked ? new InputError('That device runs an older dispatch. Update it first.', 409) : error; });
    this.current = { ...target, state: 'waiting', number, expires, device, unattended };
    this.poll();
    return this.status();
  }
  remote(target) { return new SyncRemote(target, this.send); }
  async already(origin) {
    const known = this.servers.find(origin);
    return Boolean(known) && await this.remote(known).call('asked').then(({ state }) => state === 'approved', () => false);
  }

  poll() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check().catch(() => {}).finally(() => { if (this.current?.state === 'waiting') this.poll(); }), Math.min(pollMs, this.everyMs));
    this.timer.unref();
  }
  async check() {
    const { current } = this, { state, id } = await this.remote(current).call('asked');
    if (this.current !== current || current.state !== 'waiting') return;
    if (state === 'approved') await this.accepted({ ...current, id });
    else if (state !== 'waiting') current.state = state;
  }
  async accepted({ origin, token, id, name }) {
    await this.servers.add({ origin, token, id, name });
    return this.connected(origin);
  }
  connected(origin) {
    this.current = { state: 'connected', origin };
    return this.status();
  }

  cancel() {
    this.stop();
    this.current = null;
    return this.status();
  }
  stop() { clearTimeout(this.timer); }

  status() {
    if (!this.current) return { joining: null };
    const { state, origin, name, number, expires, device, unattended, wants } = this.current;
    if (state !== 'connected') return { joining: { state, origin, name, device, number, expires, unattended, wants } };
    const server = this.servers.overview().find(item => item.origin === origin);
    return { joining: server ? { state, origin, device: server } : null };
  }
}
