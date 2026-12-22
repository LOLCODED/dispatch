import test from 'node:test';
import assert from 'node:assert/strict';
import { leaves, placePanel, shellGroup } from '../src/session-layout.mjs';
import { validSessionLayout } from '../src/preferences.mjs';

test('eight initial shells are balanced and new splits preserve existing focus and proportions on restore', () => {
  const ids = Array.from('12345678');
  const group = shellGroup(null, ids);
  assert.deepEqual(leaves(group.tree), ids);
  assert.equal(group.tree.a.a.a, '1');
  assert.equal(group.tree.b.b.b, '8');
  group.tree.ratio = 63;
  const [moved] = placePanel([group], '8', '3', 'top');
  const next = shellGroup(moved, [...ids, '9', 'a'], { target: '1', edge: 'left' });
  const restored = shellGroup(next, [...ids, '9', 'a']);
  assert.deepEqual(restored, next);
  assert.deepEqual(leaves(restored.tree), ['9', 'a', '1', '2', '8', '3', '4', '5', '6', '7']);
  assert.equal(restored.tree.ratio, 63);
  assert.equal(restored.focus, '9');
  assert.ok(validSessionLayout({ groups: [restored], current: restored.focus }));
  assert.deepEqual(shellGroup(restored, ['a']), { tree: 'a', focus: 'a' });
  assert.equal(shellGroup(restored, []), undefined);
});
