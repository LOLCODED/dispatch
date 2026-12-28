import { randomBytes } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { hostOrigin } from '../host-access.mjs';
import { wishedFor } from './grants.mjs';

export const callMs = 600_000;
const openLimit = 5, askLimit = 20;

// One of the owner's devices asks another to open itself, through a device both are connected to. That device only passes
// this on: it grants nothing, and what follows is a usual request with a number, approved on the device that was asked.
export class Calls {
  calls = new Map();
  asked = [];
  constructor({ known, now = Date.now }) { Object.assign(this, { known, now }); }

  waiting() {
    for (const [id, call] of this.calls) if (call.expires <= this.now() || !this.known(call.from) || !this.known(call.to)) this.calls.delete(id);
    return [...this.calls.values()].filter(({ state }) => state === 'waiting');
  }
  place(from, { to, wants }) {
    const now = this.now(), waiting = this.waiting().filter(call => call.from === from.id), before = waiting.find(call => call.to === to);
    if (typeof to !== 'string' || to === from.id || !this.known(to)) throw new InputError('That device is no longer connected here.', 409);
    if (before) return { id: before.id, expires: before.expires };
    this.asked = this.asked.filter(at => at > now - callMs);
    if (waiting.length >= openLimit || this.asked.length >= askLimit) throw new InputError('Too many requests. Try again in a few minutes.', 429);
    this.asked.push(now);
    const call = { id: randomBytes(8).toString('hex'), from: from.id, to, wants: wishedFor(wants), state: 'waiting', expires: now + callMs };
    this.calls.set(call.id, call);
    return { id: call.id, expires: call.expires };
  }
  forDevice(id) { return this.waiting().filter(call => call.to === id).map(({ id: call, from, wants, expires }) => ({ id: call, name: this.known(from).name, wants, expires })); }

  answer(device, { id, origin }) {
    const call = this.waiting().find(item => item.id === id && item.to === device.id);
    if (!call) throw new InputError('This request expired or was withdrawn.', 409);
    if (origin !== undefined) try { call.origin = hostOrigin(String(origin)).origin; } catch (error) { throw new InputError(error.message); }
    call.state = call.origin ? 'open' : 'declined';
    return { state: call.state };
  }
  read(device, { id, withdraw }) {
    this.waiting();
    const call = this.calls.get(id);
    if (call?.from !== device.id) return { state: 'expired' };
    if (withdraw === true) this.calls.delete(id);
    return { state: call.state, ...(call.origin && { origin: call.origin }) };
  }
}
