import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptLayout, keepCurrent, single } from '../src/session-layout.mjs';

const pair = { tree: { a: 'a', b: 'b', ratio: 50, vertical: false }, focus: 'a' };

test('a window takes over changed tabs without leaving its own', () => {
  const here = { groups: [pair, single('c')], current: 'b' };
  assert.deepEqual(adoptLayout(here, { groups: [single('c'), { ...pair, focus: 'b' }], current: 'c' }).current, 'b');
  assert.equal(adoptLayout(here, { groups: [single('c'), single('a')], current: 'c' }).current, 'a');
  assert.equal(adoptLayout(here, { groups: [single('c')], current: 'c' }).current, null);
});

test('a popped out tab never changes which tab the main window has open', () => {
  assert.equal(keepCurrent([{ ...pair, focus: 'b' }, single('c')], 'c'), 'c');
  assert.equal(keepCurrent([{ ...pair, focus: 'b' }, single('c')], 'a'), 'b');
  assert.equal(keepCurrent([single('c')], 'a'), 'c');
  assert.equal(keepCurrent([], 'a'), null);
});
