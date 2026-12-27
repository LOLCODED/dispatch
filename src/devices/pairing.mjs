import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { deviceName, wishedFor } from './grants.mjs';

const lifetimeMs = 600_000, openLimit = 5, askLimit = 20, codeAttempts = 10;
const digestShape = /^[a-f0-9]{64}$/;
const matches = (code, given) => { const a = Buffer.from(code), b = Buffer.from(given); return a.length === b.length && timingSafeEqual(a, b); };

// Requests to join, held in memory: a restart forgets them and the device asks again. The new device keeps a secret and
// sends only its digest, so nobody else can collect an approval.
export class PairRequests {
  requests = new Map();
  asked = [];
  constructor(now = Date.now) { this.now = now; }

  ask({ name, kind, tokenDigest, wants }) {
    const label = deviceName(name), now = this.now();
    if (!label) throw new InputError('Name this device, up to 60 characters.');
    if (!digestShape.test(tokenDigest ?? '')) throw new InputError('Unsupported pairing request. Update dispatch on this device.');
    const earlier = this.find(tokenDigest);
    if (earlier?.state === 'waiting') return earlier;
    this.asked = this.asked.filter(at => at > now - lifetimeMs);
    if (this.waiting().length >= openLimit || this.asked.length >= askLimit) throw new InputError('Too many devices are asking to join. Try again in a few minutes, or use a code.', 429);
    if (earlier) this.requests.delete(earlier.id);
    this.asked.push(now);
    const wished = wishedFor(wants), request = { id: randomBytes(8).toString('hex'), name: label, kind, ...(wished.length && { wants: wished }), tokenDigest, number: this.freeNumber(), state: 'waiting', createdAt: now, expires: now + lifetimeMs };
    this.requests.set(request.id, request);
    return request;
  }

  freeNumber() {
    const used = new Set(this.waiting().map(request => request.number));
    let number;
    do number = String(randomInt(100, 1000)); while (used.has(number));
    return number;
  }

  sweep() { for (const [id, request] of this.requests) if (request.expires <= this.now()) this.requests.delete(id); }
  waiting() { this.sweep(); return [...this.requests.values()].filter(request => request.state === 'waiting'); }
  list() { return this.waiting().map(({ id, name, kind, wants, number, createdAt, expires }) => ({ id, name, kind, wants, number, createdAt, expires })); }
  find(tokenDigest) { this.sweep(); return [...this.requests.values()].find(request => request.tokenDigest === tokenDigest) ?? null; }

  take(id) {
    const request = this.waiting().find(item => item.id === id);
    if (!request) throw new InputError('This request expired or was already answered.', 409);
    return request;
  }
  withdraw(tokenDigest) { const request = this.find(tokenDigest); if (request) this.requests.delete(request.id); }
  decline(id) { this.take(id).state = 'declined'; }
  approve(id) { const request = this.take(id); this.requests.delete(id); return request; }
}

// One code at a time. It works once and carries the access its owner chose when making it.
export class PairCode {
  pending = null;
  constructor(now = Date.now) { this.now = now; }
  issue(access, owner = null) {
    this.pending = { code: randomBytes(12).toString('base64url'), access, owner, expires: this.now() + lifetimeMs, attempts: codeAttempts };
    return { code: this.pending.code, expires: this.pending.expires };
  }
  redeem(code, name, allowed) {
    const label = deviceName(name), { pending } = this;
    if (!label || !pending || pending.expires <= this.now() || pending.attempts-- <= 0 || typeof code !== 'string' || !matches(pending.code, code.trim()) || !allowed(pending.access)) return null;
    this.pending = null;
    return { name: label, access: pending.access, owner: pending.owner };
  }
}
