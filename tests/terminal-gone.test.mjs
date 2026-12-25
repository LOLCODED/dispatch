import assert from 'node:assert/strict';
import test from 'node:test';
import { goneReason, goneSummary, withoutTerminals } from '../web/lib/terminal-gone.mjs';

test('every kind of tab that cannot come back has its own reason', () => {
  assert.equal(goneReason({ profile: 'shell' }), 'shell');
  assert.equal(goneReason({ profile: 'cursor' }), 'other');
  assert.equal(goneReason({ profile: 'codex' }), 'unknown');
  assert.equal(goneReason({ profile: 'claude', sessionId: 'a' }, 'none'), 'unsaved');
  assert.equal(goneReason({ profile: 'claude', sessionId: 'a' }, 'folder'), 'folder');
  assert.equal(goneReason({ profile: 'claude', sessionId: 'a', runId: 'r' }, 'none'), 'chat');
});

test('the note groups tabs by reason, keeps long lists short and offers earlier sessions only when that helps', () => {
  const shells = ['One', 'Two', 'Three', 'Four', 'Five'].map(name => ({ name, profile: 'shell', reason: 'shell' }));
  const { title, lines, earlier } = goneSummary(shells);
  assert.equal(title, '5 tabs did not come back');
  assert.match(lines.join(), /^One \(Shell\), Two \(Shell\), Three \(Shell\), and 2 more: a shell/);
  assert.equal(earlier, false);
  assert.equal(goneSummary([{ name: 'Shop', profile: 'codex', reason: 'unknown' }]).earlier, true);
});

test('a closed terminal is forgotten in every layout', () => {
  const layouts = { all: { groups: [], terminals: [{ id: 'a' }, { id: 'b' }] }, shop: { groups: [] } };
  assert.deepEqual(withoutTerminals(layouts, ['a']), { all: { groups: [], terminals: [{ id: 'b' }] }, shop: { groups: [] } });
});
