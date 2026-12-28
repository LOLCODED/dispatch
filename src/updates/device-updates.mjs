import { spawn } from 'node:child_process';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { InputError } from '../engine.mjs';
import { processAlive } from '../process-identity.mjs';
import { root } from '../app-assets.mjs';
import { downloadRelease } from './download.mjs';
import { Installation } from './installation.mjs';
import { channels, latestRelease, newsSince, platformKey, releaseName } from './releases.mjs';

// The exit code that asks the launcher to start again on the version that was just downloaded.
export const restartForUpdate = 75;
const firstCheckMs = 20_000, checkEveryMs = 15 * 60_000, staleMs = 60_000, busyMs = 2000, switchLimitMs = 5 * 60_000, newsShown = 12;
const active = new Set(['downloading', 'waiting', 'switching']);

const installedRelease = installation => installation?.release(Number(basename(root))) ?? null;
// Until someone chooses, a device stays on the channel it was installed from.
export const channelOf = (device, release = installedRelease(Installation.of(root))) => channels.includes(device.data.channel) ? device.data.channel : release?.channel ?? 'stable';

export async function updateHere(updates, { action, channel, now }) {
  if (action === 'start') return updates.start({ channel, now: now === true });
  if (action === 'cancel') return updates.cancel();
  if (action === 'check') return updates.fresh();
  if (action === 'status') return updates.status();
  throw new InputError('Choose what to do with this update.');
}

// The updates of this one device: what it runs, what is newer, and the way there. Every profile's service reads the same
// status, and only one of them does the work.
export class DeviceUpdates {
  constructor({ installation, device, activity, quit, send = fetch, key, feed, launch = spawn, delay = sleep }) {
    Object.assign(this, { installation, device, activity, quit, send, key, feed, launch, delay, latest: null, checkedAt: null, error: null });
    this.release = installation?.release(installation.current) ?? null;
  }
  get channel() { return channelOf(this.device, this.release); }
  setChannel(channel) {
    if (!channels.includes(channel)) throw new InputError('Choose stable or preview.');
    if (channel === this.channel) return;
    this.device.update({ channel });
  }

  // Work whose process is gone, for example after a power cut, is not going on any more.
  get progress() {
    const status = this.installation.status, gone = status.phase === 'switching' ? Date.now() - status.at > switchLimitMs : active.has(status.phase) && !processAlive(status.pid);
    return gone ? { phase: 'idle' } : status;
  }
  set progress(value) { this.installation.status = { pid: process.pid, at: Date.now(), ...value }; }

  // A Mac's download follows a little later than the others, and is offered only once it is there.
  get newer() { return this.latest?.channel === this.channel && this.latest.platforms?.[platformKey()] && this.latest.build > this.release.build ? this.latest : null; }
  status() {
    if (!this.installation) return { managed: false };
    const { build } = this.release, { phase, percent, chats, terminals, error, from, to, step, at } = this.progress, newer = this.newer;
    return { managed: true, kind: this.installation.kind, build, name: releaseName(this.release), channel: this.channel, phase, ...(percent !== undefined && { percent }), ...(chats !== undefined && { chats }), ...(terminals && { terminals }), ...(step && { step }), ...(to && { to }),
      ...(phase === 'done' && { at, news: newsSince(this.release, from).slice(0, newsShown) }), ...(phase === 'failed' && { at, wentBack: Boolean(from) }), problem: phase === 'failed' ? error : null, checkProblem: this.error, checkedAt: this.checkedAt, newer: newer && { build: newer.build, name: releaseName(newer), news: newsSince(newer, build).slice(0, newsShown) } };
  }

  async check() {
    if (!this.installation) return this.status();
    const { channel } = this;
    try {
      const latest = await latestRelease(channel, { send: this.send, key: this.key, ...(this.feed && { feed: this.feed }) });
      if (channel === this.channel) { this.latest = latest; this.error = null; }
    } catch (error) { if (!error.status) throw error; this.error = error.message; }
    this.checkedAt = Date.now(); this.checkedChannel = channel;
    return this.status();
  }
  fresh() { return this.checkedChannel === this.channel && Date.now() - this.checkedAt < staleMs ? this.status() : this.check(); }
  schedule() {
    if (!this.installation) return () => {};
    const tick = () => this.check().catch(error => console.error('Looking for a new version:', error.message)), first = setTimeout(tick, firstCheckMs), every = setInterval(tick, checkEveryMs);
    first.unref(); every.unref();
    return () => { clearTimeout(first); clearInterval(every); this.cancel(); };
  }

  // Answers at once; the status says how far it is. Asking twice changes nothing, except that `now` stops waiting for chats.
  async start({ channel, now = false } = {}) {
    if (!this.installation) throw new InputError(`${this.device.name} runs dispatch from a checkout. Update it there with Git.`, 409);
    if (this.installation.kind === 'host' && process.env.DISPATCH_LAUNCHER !== '1') throw new InputError(`${this.device.name} was not started by its launcher, so it cannot restart itself. See “Update a server” in the guide.`, 409);
    if (this.work || active.has(this.progress.phase)) { this.now ||= now; return this.status(); }
    if (channel) this.setChannel(channel);
    return this.starting ??= this.begin(now).finally(() => { this.starting = null; });
  }
  async begin(now) {
    await this.check();
    if (this.error) throw new InputError(this.error, 502);
    if (!this.newer) { this.progress = { phase: 'idle' }; return this.status(); }
    this.now = now;
    this.stopper = new AbortController();
    this.progress = { phase: 'downloading', percent: 0, to: this.latest.build };
    this.work = this.run(this.latest, this.stopper.signal).catch(error => this.failed(error)).finally(() => { this.work = null; this.now = false; });
    return this.status();
  }
  cancel() { this.stopper?.abort(); return this.status(); }
  dismiss() { if (this.installation && ['done', 'failed'].includes(this.progress.phase)) this.progress = { phase: 'idle' }; }
  failed(error) {
    if (this.stopper.signal.aborted) { this.progress = { phase: 'idle' }; return; }
    if (!error.status) console.error('Update:', error);
    this.progress = { phase: 'failed', to: this.latest.build, error: error.status ? error.message : 'Something went wrong while getting the new version.' };
  }

  async run(release, signal) {
    let shown = 0;
    await downloadRelease(this.installation, release, { send: this.send, signal, onProgress: percent => { if (percent !== shown) { shown = percent; this.progress = { phase: 'downloading', percent, to: release.build }; } } });
    for (let last = null; ; await this.delay(busyMs, null, { signal })) {
      const { chats, working, terminals } = await this.activity();
      if (!working || this.now) break;
      if (last !== `${chats} ${terminals}`) this.progress = { phase: 'waiting', chats, terminals, to: release.build };
      last = `${chats} ${terminals}`;
    }
    signal.throwIfAborted();
    this.installation.pending = { from: this.release.build, to: release.build };
    this.progress = { phase: 'switching', step: 'backup', from: this.release.build, to: release.build };
    this.restart();
  }

  // The app's switch runs on its own, outside the service it stops. A server leaves, and its launcher does the rest.
  restart() {
    if (this.installation.kind === 'host') { process.exitCode = restartForUpdate; return void this.quit(); }
    const { build } = this.release;
    this.launch(this.installation.node(build), [join(this.installation.version(build), 'bin/launch.mjs'), 'app-switch', '--data-dir', this.device.root], { cwd: this.installation.base, detached: true, stdio: 'ignore' }).unref();
  }
}
