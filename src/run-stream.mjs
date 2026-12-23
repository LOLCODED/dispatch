import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError } from './engine.mjs';

const streamType = /^[a-z]+\/[a-z0-9.+-]{1,60}$/;
const limits = { total: 12, checkMs: 5_000 };

// Passes a connector's live bytes to a run tile. Every stream ends with its viewer, its run or its permission.
export class RunStreams {
  constructor({ clients, checkMs = limits.checkMs, total = limits.total }) { Object.assign(this, { clients, checkMs, total, open: new Set() }); }

  async send(res, offered, allowed) {
    const { stream, type } = offered ?? {};
    if (!(stream instanceof Readable) || !streamType.test(type ?? '')) throw new InputError('The connector did not offer a stream.', 502);
    if (this.open.size >= this.total) { stream.destroy(); throw new InputError('Too many live streams are open. Close one and try again.', 429); }
    const close = () => stream.destroy();
    const timer = setInterval(() => { try { allowed(); } catch { close(); } }, this.checkMs);
    this.open.add(stream); this.clients.add(close);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Media-Type': type, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    try { await pipeline(stream, res); } catch { /* The viewer left or the source ended. Both close the stream. */ }
    finally { clearInterval(timer); this.open.delete(stream); this.clients.delete(close); }
  }
}
