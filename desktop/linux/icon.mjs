import { crc32, deflateSync } from 'node:zlib';

const lime = [0xd3, 0xf6, 0x6b], ink = [0x20, 0x27, 0x18], red = [0xe5, 0x48, 0x4d], samples = 4;
const arrow = [[12, 28, 28, 12], [13, 12, 28, 12], [28, 12, 28, 27]];

function tile(x, y) {
  const dx = Math.max(Math.abs(x - 20) - 9, 0), dy = Math.max(Math.abs(y - 20) - 9, 0);
  return Math.hypot(dx, dy) <= 10;
}

function onSegment(x, y, [x1, y1, x2, y2]) {
  const length = (x2 - x1) ** 2 + (y2 - y1) ** 2, along = Math.min(1, Math.max(0, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / length));
  return Math.hypot(x - x1 - along * (x2 - x1), y - y1 - along * (y2 - y1)) <= 1.5;
}

function colorAt(x, y, badge) {
  if (badge) {
    const distance = Math.hypot(x - 31, y - 9);
    if (distance <= 8) return red;
    if (distance <= 10) return null;
  }
  if (!tile(x, y)) return null;
  return arrow.some(segment => onSegment(x, y, segment)) ? ink : lime;
}

function pixel(column, row, size, badge) {
  const sum = [0, 0, 0, 0];
  for (let sample = 0; sample < samples ** 2; sample++) {
    const x = (column + (sample % samples + 0.5) / samples) * 40 / size, y = (row + (Math.floor(sample / samples) + 0.5) / samples) * 40 / size;
    const color = colorAt(x, y, badge);
    if (color) { color.forEach((value, index) => { sum[index] += value; }); sum[3]++; }
  }
  return [...sum.slice(0, 3).map(value => sum[3] ? Math.round(value / sum[3]) : 0), Math.round(sum[3] / samples ** 2 * 255)];
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length); body.copy(framed, 4); framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

// Draws the dispatch logo without an image library, so the build needs no rasterizer.
export function logoPng(size, { badge = false } = {}) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) rows.set(pixel(column, row, size, badge), row * (size * 4 + 1) + 1 + column * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
