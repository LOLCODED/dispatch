import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomFor, slotAt } from '../web/lib/drag-room.mjs';

const spans = [{ start: 0, end: 100 }, { start: 103, end: 153 }, { start: 156, end: 356 }];
const settled = (from, to) => {
  const moved = spans.map((span, index) => ({ index, start: span.start + roomFor(spans, from, to)[index], size: span.end - span.start })).sort((a, b) => a.start - b.start);
  return { order: moved.map(item => item.index), gaps: moved.slice(1).map((item, index) => item.start - moved[index].start - moved[index].size), first: moved[0].start };
};

test('items make room exactly where they land once the held one is dropped', () => {
  for (const [from, to, order] of [[0, 2, [1, 2, 0]], [2, 0, [2, 0, 1]], [0, 1, [1, 0, 2]], [2, 1, [0, 2, 1]]]) assert.deepEqual(settled(from, to), { order, gaps: [3, 3], first: 0 });
  assert.deepEqual(roomFor(spans, 1, 1), [0, 0, 0]);
});

test('the pointer picks the item it is over, and the last one past the end', () => {
  assert.deepEqual([-5, 40, 101, 160, 900].map(position => slotAt(spans, position)), [0, 0, 1, 2, 2]);
});
