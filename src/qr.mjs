// A QR code for short text, so a phone can open a one-time link. Byte mode, error correction level M, versions 1 to 10.
const blocks = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const alignment = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const masks = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];

const exp = [], log = [];
for (let power = 0, value = 1; power < 255; power++) { exp[power] = value; log[value] = power; value <<= 1; if (value > 255) value ^= 0x11d; }
const multiply = (a, b) => a && b ? exp[(log[a] + log[b]) % 255] : 0;

function correction(data, size) {
  let generator = [1];
  for (let i = 0; i < size; i++) generator = [...generator, 0].map((value, index) => value ^ multiply(generator[index - 1] ?? 0, exp[i]));
  const rest = [...data, ...Array(size).fill(0)];
  for (let i = 0; i < data.length; i++) { const lead = rest[i]; generator.forEach((value, index) => { rest[i + index] ^= multiply(value, lead); }); }
  return rest.slice(data.length);
}

function layout(version) {
  const [size, ...groups] = blocks[version], lengths = [];
  for (let i = 0; i < groups.length; i += 2) lengths.push(...Array(groups[i]).fill(groups[i + 1]));
  return { size, lengths, capacity: lengths.reduce((sum, length) => sum + length, 0) };
}

function codewords(bytes, version) {
  const { size, lengths, capacity } = layout(version), bits = [];
  const push = (value, count) => { for (let bit = count - 1; bit >= 0; bit--) bits.push(value >> bit & 1); };
  push(4, 4); push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0; data.length < capacity; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  let start = 0;
  const parts = lengths.map(length => data.slice(start, start += length)), extra = parts.map(part => correction(part, size));
  const woven = list => Array.from({ length: Math.max(...list.map(part => part.length)) }, (_, i) => list.flatMap(part => i < part.length ? [part[i]] : [])).flat();
  return [...woven(parts), ...woven(extra)];
}

const remainder = (value, generator, length) => { let rest = value << length; for (let bit = 31 - Math.clz32(rest); bit >= length; bit = 31 - Math.clz32(rest)) rest ^= generator << bit - length; return rest; };

function frame(version) {
  const side = version * 4 + 17, grid = Array.from({ length: side }, () => Array(side).fill(null)), set = (x, y, dark) => { if (grid[y]?.[x] !== undefined) grid[y][x] = Boolean(dark); };
  for (const [cx, cy] of [[3, 3], [side - 4, 3], [3, side - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const ring = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, ring !== 2 && ring !== 4); }
  for (const cx of alignment[version]) for (const cy of alignment[version]) if (grid[cy][cx] === null) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  for (let i = 8; i < side - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  if (version >= 7) { const info = version << 12 | remainder(version, 0x1f25, 12); for (let i = 0; i < 18; i++) { const a = side - 11 + i % 3, b = Math.floor(i / 3); set(a, b, info >> i & 1); set(b, a, info >> i & 1); } }
  format(grid, 0);
  return grid;
}

function format(grid, mask) {
  const side = grid.length, value = (mask << 10 | remainder(mask, 0x537, 10)) ^ 0x5412, bit = i => Boolean(value >> i & 1);
  for (let i = 0; i < 15; i++) {
    grid[i < 6 ? i : i < 8 ? i + 1 : side - 15 + i][8] = bit(i);
    grid[8][i < 8 ? side - 1 - i : i < 9 ? 7 : 14 - i] = bit(i);
  }
  grid[side - 8][8] = true;
}

function fill(grid, words, mask) {
  const side = grid.length, reserved = grid.map(row => row.map(cell => cell !== null)), out = grid.map(row => [...row]);
  let index = 0;
  for (let right = side - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    const up = (right + 1 & 2) === 0;
    for (let step = 0; step < side; step++) for (const x of [right, right - 1]) {
      const y = up ? side - 1 - step : step;
      if (reserved[y][x]) continue;
      out[y][x] = Boolean((words[index >> 3] ?? 0) >> 7 - (index & 7) & 1) !== (masks[mask](x, y) === 0);
      index++;
    }
  }
  format(out, mask);
  return out;
}

function penalty(grid) {
  const side = grid.length, lines = [...grid, ...grid.map((_, x) => grid.map(row => row[x]))].map(line => line.map(Number).join(''));
  const runs = lines.reduce((sum, line) => sum + (line.match(/0{5,}|1{5,}/g) ?? []).reduce((total, run) => total + run.length - 2, 0), 0);
  const finders = lines.reduce((sum, line) => sum + (line.match(/(?=10111010000|00001011101)/g)?.length ?? 0) * 40, 0);
  let squares = 0;
  for (let y = 1; y < side; y++) for (let x = 1; x < side; x++) if (grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) squares += 3;
  const dark = grid.flat().filter(Boolean).length / side ** 2;
  return runs + finders + squares + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

// Rows of true for dark, without the quiet border that whoever draws it has to leave.
export function qrCode(text) {
  const bytes = new TextEncoder().encode(text), version = blocks.findIndex((_, item) => item && bytes.length + (item < 10 ? 2 : 3) <= layout(item).capacity);
  if (version < 0) throw new Error('This text is too long for a QR code.');
  const grid = frame(version), words = codewords(bytes, version);
  return masks.map((_, mask) => fill(grid, words, mask)).sort((a, b) => penalty(a) - penalty(b))[0];
}
