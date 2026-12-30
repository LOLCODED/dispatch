import { PictureSession } from './jobs/picture.mjs';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { browserEvents, frameStream } from './browser-live.mjs';
import { waitForUrl } from './browser-smoke.mjs';
import { boundElements } from './browser-tool.mjs';
import { InputError } from './engine.mjs';

const lingerMs = 30_000, readyMs = 20_000;
const within = (value, low, high) => Math.min(high, Math.max(low, Math.round(value)));

function sizeOf(size) {
  if (![size?.width, size?.height].every(Number.isFinite)) throw new InputError('A size needs a width and a height.');
  return { width: within(size.width, 320, 2560), height: within(size.height, 240, 1600) };
}

// The app a job serves, in a browser of dispatch's own, so it can be used from any device and after the agent's turn ended.
export class AppViews {
  constructor(live, { linger = lingerMs, ready = readyMs } = {}) { this.live = live; this.linger = linger; this.ready = ready; this.open = new Map(); }

  get root() { return join(this.live.profileRoot, '.apps'); }

  #forgetOld() {
    if (!existsSync(this.root)) return;
    const kept = new Set(this.live.jobs.running.map(job => job.id));
    for (const name of readdirSync(this.root)) if (!kept.has(name) && !this.open.has(name)) rmSync(join(this.root, name), { recursive: true, force: true, maxRetries: 3 });
  }

  async #start(job) {
    if (job.screen) return new PictureSession({ ...this.live.jobs.runner.screen(job.id), ...(job.screen !== 'use' && { taps: null }) });
    this.#forgetOld();
    const session = await this.live.browserSession().open({ profileDir: join(this.root, job.id) });
    try {
      await waitForUrl(job.url, this.ready).catch(() => { throw new InputError(`${job.name} does not answer at ${job.url} yet.`, 503); });
      await session.call('navigate', { url: job.url });
      return session;
    } catch (error) { await session.close(); throw error; }
  }

  async #session(id) {
    const job = this.live.jobs.app(id), known = this.open.get(id);
    if (known) { const session = await known.opening; if (!session.closed) return session; }
    const view = { opening: this.#start(job), viewers: 0 };
    this.open.set(id, view);
    try { return await view.opening; } catch (error) { if (this.open.get(id) === view) this.open.delete(id); throw error; }
  }

  async watch(id) {
    const session = await this.#session(id), view = this.open.get(id);
    clearTimeout(view.timer); view.viewers++;
    const stream = frameStream(session);
    stream.once('close', () => { if (--view.viewers) return; view.timer = setTimeout(() => this.#close(id, view), this.linger); view.timer.unref(); });
    return { offered: { stream, type: 'application/x-dispatch-frames' }, allowed: () => { this.live.jobs.app(id); if (session.closed) throw new InputError('The app view closed.', 404); } };
  }

  async control(id, { events, size }) {
    this.live.jobs.app(id);
    const session = await this.open.get(id)?.opening;
    if (!session || session.closed) throw new InputError('The app is not open here.', 404);
    if (size !== undefined && session.send) await session.send('size', sizeOf(size));
    if (events !== undefined) await session.input(browserEvents(events));
    return { ok: true };
  }

  async parts(id) {
    if (this.live.jobs.app(id).screen) throw new InputError('This is a picture. It has no parts.', 409);
    const { url, elements, viewport } = await (await this.#session(id)).send('parts');
    return { url, size: viewport, elements: boundElements(elements) ?? [] };
  }

  async #close(id, view) {
    if (view.viewers) return;
    if (this.open.get(id) === view) this.open.delete(id);
    await (await view.opening).close();
  }

  async close() { const views = [...this.open.values()]; this.open.clear(); await Promise.allSettled(views.map(async view => { clearTimeout(view.timer); await (await view.opening).close(); })); }
}
