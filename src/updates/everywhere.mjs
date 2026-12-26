import { setTimeout as sleep } from 'node:timers/promises';
import { InputError } from '../engine.mjs';

const pollMs = 1500, restartLimitMs = 8 * 60_000;
const moving = new Set(['downloading', 'waiting', 'switching']);

// Updates several devices from here. This one goes last, because its own window has to open again.
export class UpdatesEverywhere {
  constructor({ updates, servers, delay = sleep }) { Object.assign(this, { updates, servers, delay, targets: [], waits: new Map() }); }
  status() { return this.targets; }
  dismiss() {
    this.updates.dismiss();
    this.targets = this.targets.filter(({ state }) => ['working', 'next'].includes(state));
    return this.targets;
  }

  start({ origins = [], self = false, now = false }) {
    for (const origin of origins) if (!this.servers.find(origin)) throw new InputError('Choose one of your devices.', 404);
    const { channel } = this.updates;
    for (const origin of origins) this.follow(origin, { channel, now });
    if (self) this.targets = [...this.targets.filter(target => target.origin), { origin: null, state: 'next' }];
    this.last ??= self ? this.finish(now).finally(() => { this.last = null; }) : null;
    return this.last;
  }
  cancel({ origin = null }) {
    this.targets = this.targets.filter(target => target.origin !== origin);
    if (!origin) return this.updates.cancel();
    this.servers.wantUpdate(origin, null);
    return this.servers.callUpdate(origin, { action: 'cancel' }).catch(error => { if (!error.status) throw error; });
  }

  set(origin, change) { this.targets = this.targets.map(target => target.origin === origin ? { ...target, ...change } : target); }
  has(origin) { return this.targets.some(target => target.origin === origin); }
  follow(origin, request) {
    this.targets = [...this.targets.filter(item => item.origin !== origin), { origin, state: 'working', problem: null }];
    this.waits.set(origin, this.one(origin, request).catch(error => { if (!error.status) console.error('Update of a device:', error); this.set(origin, { state: 'failed', problem: error.status ? error.message : 'Something went wrong.' }); }));
  }

  async one(origin, request) {
    let status;
    try { status = await this.servers.callUpdate(origin, { action: 'start', ...request }); } catch (error) {
      if (!error.unreachable) throw error;
      this.servers.wantUpdate(origin, { channel: request.channel });
      return this.set(origin, { state: 'later' });
    }
    const to = status.newer?.build ?? status.to;
    for (let silentSince = null; this.has(origin) && moving.has(status.phase);) {
      const { phase, percent, step, chats, terminals } = status;
      this.set(origin, { progress: { phase, percent, step, chats, terminals } });
      await this.delay(pollMs);
      try { status = await this.servers.callUpdate(origin, { action: 'status' }); silentSince = null; } catch (error) {
        if (!error.status || error.revoked) throw error;
        silentSince ??= Date.now();
        if (Date.now() - silentSince > restartLimitMs) throw new InputError('It has not come back yet. Look at that device.', 504);
      }
    }
    if (status.phase === 'failed') return this.set(origin, { state: 'failed', problem: status.problem ?? 'The new version did not start.', wentBack: Boolean(status.wentBack) });
    if (to && status.build < to) return this.set(origin, { state: 'stopped' });
    this.set(origin, { state: 'done' });
  }

  async finish(now) {
    await Promise.all(this.waits.values());
    if (!this.has(null)) return;
    this.set(null, { state: 'working' });
    try { if (!moving.has((await this.updates.start({ now })).phase)) this.set(null, { state: 'done' }); } catch (error) { if (!error.status) throw error; this.set(null, { state: 'failed', problem: error.message }); }
  }
}
