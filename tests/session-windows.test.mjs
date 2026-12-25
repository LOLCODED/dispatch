import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptLayout, keepCurrent, placeTab, single } from '../src/session-layout.mjs';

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

test('a tab takes its place among the tabs that this window shows', () => {
  const groups = ['a', 'b', 'c', 'd'].map(single), away = new Set(['b']), shown = group => !away.has(group.tree);
  const place = (id, index) => placeTab(groups, id, index, shown).map(group => group.tree).join('');
  assert.equal(place('a', 1), 'bcad');
  assert.equal(place('d', 0), 'dabc');
  assert.equal(place('a', 9), 'bcda');
  assert.equal(placeTab([single('a'), single('b')], 'a', 0, () => false).at(-1).tree, 'a');
});
