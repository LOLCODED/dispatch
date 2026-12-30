import { appendFile, readFile, stat } from 'node:fs/promises';

const everyMs = 100, limits = { picture: 12_000_000, taps: 5_000_000 };
const jpeg = bytes => bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) > Math.max(1, bytes.length - 64);
const png = bytes => bytes.length > 20 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.includes('IEND', bytes.length - 12);

export const pictureType = bytes => jpeg(bytes) ? 'image/jpeg' : png(bytes) ? 'image/png' : null;

// The newest whole picture. A program may be halfway through writing one, so that one waits for the next look.
export async function newestPicture(path, known = null) {
  const info = await stat(path).catch(() => null);
  if (!info || !info.isFile() || !info.size || info.size > limits.picture) return null;
  const mark = `${info.mtimeMs}:${info.size}`;
  if (mark === known) return null;
  const bytes = await readFile(path).catch(() => null), type = bytes && pictureType(bytes);
  return type ? { mark, bytes, type } : null;
}

// A picture that a program keeps writing, watched the way a browser is: same pictures out, same hands in.
export class PictureSession {
  constructor({ picture, taps }) { Object.assign(this, { picture, taps, closed: false, viewers: new Set(), mark: null, last: null }); this.#look(); }

  #look() {
    this.timer = setTimeout(async () => {
      const found = this.viewers.size ? await newestPicture(this.picture, this.mark) : null;
      if (this.closed) return;
      if (found) { this.mark = found.mark; this.last = found.bytes; for (const viewer of this.viewers) viewer.show(found.bytes); }
      this.#look();
    }, everyMs);
    this.timer.unref();
  }

  watch(show, end) {
    const viewer = { show, end }; this.viewers.add(viewer);
    if (this.last) show(this.last);
    return () => this.viewers.delete(viewer);
  }

  async input(events) {
    if (!this.taps) return;
    const info = await stat(this.taps).catch(() => null);
    if (info?.size > limits.taps) return;
    await appendFile(this.taps, events.map(event => `${JSON.stringify(event)}\n`).join(''), { mode: 0o600 });
  }

  async close() { this.closed = true; clearTimeout(this.timer); for (const { end } of this.viewers) end(); this.viewers.clear(); }
}
