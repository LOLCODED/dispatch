import assert from 'node:assert/strict';
import test from 'node:test';
import { countViolations, newViolations } from '../scripts/check-ui.mjs';
import { groupingAfter } from '../src/chat-projects.mjs';

test('a page that bypasses the UI library is reported, the library itself is not', () => {
  const button = '<button type="button">Go</button>';
  const counts = countViolations([{ path: 'web/pages/New.jsx', text: button }, { path: 'web/components/ui/button.jsx', text: button }, { path: 'web/new.css', text: 'a { color:#fff; border-radius:var(--radius-box); }' }]);
  assert.deepEqual(counts, { 'raw-button': { 'web/pages/New.jsx': 1 }, 'fixed-colour': { 'web/new.css': 1 } });
  assert.equal(newViolations(counts, {}).length, 2);
  assert.deepEqual(newViolations(counts, counts), []);
});

test('words that say something is loading are reported, a placeholder with a label is not', () => {
  const counts = countViolations([{ path: 'web/pages/New.jsx', text: `<p>Loading runs…</p>{busy ? 'Checking…' : ''}<SkeletonRows label="Reading runs"/>` }]);
  assert.deepEqual(counts, { 'loading-words': { 'web/pages/New.jsx': 2 } });
});

test('two refusals in a row stop one kind of suggestion, and accepting starts the count again', () => {
  const grouping = { ticket: 'ask', repositories: 'ask' };
  const once = groupingAfter({ grouping, refusals: {} }, 'ticket', false);
  assert.deepEqual(once, { stopped: false, refusals: { ticket: 1 } });
  assert.equal(groupingAfter({ grouping, refusals: once.refusals }, 'repositories', false).stopped, false);
  assert.equal(groupingAfter({ grouping, refusals: once.refusals }, 'ticket', false).stopped, true);
  assert.deepEqual(groupingAfter({ grouping, refusals: once.refusals }, 'ticket', true), { stopped: false, refusals: { ticket: 0 } });
});
