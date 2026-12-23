import { randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { hostOrigin } from '../host-access.mjs';
import { shareable } from '../sync/collect.mjs';
import { SyncRemote } from '../sync/remote.mjs';
import { deviceName, digest, validPermissions } from './grants.mjs';

const pollMs = 2000;
const outdated = 'This server runs an older dispatch that cannot show requests. Update it, or connect with a code.';

// Connecting this computer to a server, to run chats there, to store this profile there, or both. It asks an owner to
// approve or uses a code. No chat is copied until the server said yes to storing this very profile.
export class Joining {
  current = null;
  constructor({ sync, servers }) { Object.assign(this, { sync, servers }); }

  prepare({ origin, name, profile, wants }) {
    const { sync } = this, wanted = validPermissions(wants), label = deviceName(name);
    if (sync.host) throw new InputError('This is the server. Connect your other computers to it.');
    if (wanted.includes('profile') && sync.config) throw new InputError('This profile is already stored on a server. Move it back to this computer first.', 409);
    if (!label) throw new InputError('Name this computer, up to 60 characters.');
    let address;
    try { address = hostOrigin(String(origin ?? '').trim()).origin; } catch (error) { throw new InputError(error.message); }
    this.cancel();
    return { origin: address, name: label, profile: deviceName(profile) ?? 'This profile', wants: wanted };
  }

  remote(target) { return new SyncRemote(target, this.sync.send); }
  // One connection serves both uses, so a second one only asks for the permission that is missing.
  connection(origin) {
    const { config } = this.sync, server = this.servers.find(origin);
    return server ?? (config?.origin === origin ? { token: config.token, id: config.deviceId, name: config.name } : null);
  }

  async withCode(input) {
    const target = this.prepare(input), { id, token, access = ['profile'] } = await this.remote({ origin: target.origin }).pair({ code: String(input.code ?? '').trim(), name: target.name });
    await this.accepted({ ...target, id, token, access });
    return this.status();
  }

  async ask(input) {
    const target = this.prepare(input), known = this.connection(target.origin);
    if (known) return this.askMore({ ...target, token: known.token, id: known.id, name: known.name });
    const token = randomBytes(32).toString('base64url');
    const asked = await this.remote({ origin: target.origin }).ask({ name: target.name, tokenDigest: digest(token), wants: target.wants }).catch(error => { throw error.unsupported || error.revoked ? new InputError(outdated, 409) : error; });
    return this.wait({ ...target, token, ...asked });
  }
  async askMore(target) {
    const remote = this.remote(target), { access = [] } = await remote.asked();
    if (target.wants.every(item => access.includes(item))) { await this.accepted({ ...target, access }); return this.status(); }
    const asked = await remote.call('more', { wants: target.wants }).catch(error => { throw error.unsupported ? new InputError(outdated, 409) : error; });
    return this.wait({ ...target, ...asked });
  }

  wait({ number, expires, ...target }) {
    this.current = { ...target, state: 'waiting', number, expires };
    this.poll();
    return this.status();
  }
  poll() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check().catch(() => {}).finally(() => { if (this.current?.state === 'waiting') this.poll(); }), Math.min(pollMs, this.sync.everyMs));
    this.timer.unref();
  }

  async check() {
    const { current } = this, answer = await this.remote(current).asked();
    if (this.current !== current || current.state !== 'waiting') return;
    const { state, access = [], id, name, asking } = answer;
    if (state === 'approved' && !asking) {
      if (!current.wants.some(item => access.includes(item))) current.state = 'declined';
      else await this.accepted({ ...current, id, name, access });
    } else if (state !== 'approved' && state !== 'waiting') current.state = state;
  }

  async accepted(target) {
    const { wants, access, origin, token, id, name } = target, granted = item => wants.includes(item) && access.includes(item);
    if (granted('run') || granted('manage')) this.servers.add({ origin, token, id, name });
    this.current = null;
    if (granted('profile')) await this.store(target);
    const missing = wants.filter(item => !access.includes(item));
    if (missing.length && !this.current) this.current = { ...target, state: 'partly', missing };
  }

  // A server stores one profile. When it already has another, the owner decides before anything is copied.
  async store(target) {
    const { sync } = this, mine = sync.identity.ensure(target.profile), chats = sync.engine.runs.filter(run => shareable(run) && !run.previousRunId).length;
    const offered = await this.remote(target).call('offer', { id: mine.id, name: target.profile }).catch(error => { if (error.unsupported) return { same: true }; throw error; });
    if (offered.same || !chats) return this.finish(target, offered.stored ?? { id: mine.id, name: target.profile });
    this.current = { ...target, state: 'combine', stored: offered.stored, chats };
  }
  finish(target, profile) {
    this.current = null;
    this.sync.identity.keep(profile);
    this.sync.begin(target);
  }
  combine() {
    if (this.current?.state !== 'combine') throw new InputError('Connect to a server first.', 409);
    this.finish(this.current, this.current.stored);
    return this.status();
  }

  cancel() {
    const { current } = this;
    this.stop();
    this.current = null;
    if (current?.state === 'combine') this.remote(current).call('leave', { access: ['profile'] }).catch(() => {});
    return this.status();
  }
  stop() { clearTimeout(this.timer); }

  status() {
    if (!this.current) return { joining: null };
    const { state, origin, name, wants, number, expires, chats, stored, missing } = this.current;
    return { joining: { state, origin, name, wants, ...(state === 'waiting' && { number, expires }), ...(state === 'combine' && { chats, stored: stored.name }), ...(missing && { missing }) } };
  }
}
