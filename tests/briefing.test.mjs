import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopBrief, reviewOutcome } from '../src/briefing.mjs';
import { boardView } from '../src/board-state.mjs';
import { attentionOf } from '../web/lib/attention.mjs';
import { briefing } from '../src/director-control.mjs';

const review = (id, summary) => ({ id, kind: 'answer', title: 'Review PR ' + id, status: 'ready', summary });
test('review verdicts distinguish missing evidence, findings and unclassified replies', () => {
  assert.equal(reviewOutcome(review('1', '**Verdict: Hold** for tests')), 'findings');
  assert.equal(reviewOutcome(review('1', 'No findings.\n\nI could not access the diff.')), 'incomplete');
  assert.equal(reviewOutcome(review('1', 'No findings, except for a regression.')), 'unknown');
  assert.equal(reviewOutcome(review('1', 'Done')), 'unknown');
  assert.equal(reviewOutcome(review('1', 'Approved. Follow up on the naming issue.')), 'unknown');
  assert.equal(reviewOutcome(review('1', 'No blocking findings. Minor bug on retry.')), 'unknown');
  assert.equal(reviewOutcome(review('1', 'No findings. I did not have access to the patch.')), 'incomplete');
  assert.equal(reviewOutcome({ ...review('1', ''), status: 'cancelled' }), undefined);
  assert.equal(reviewOutcome({ ...review('1', 'Approved.'), status: 'failed' }), 'incomplete');
  assert.equal(reviewOutcome({ ...review('1', 'Approved.'), title: 'How does the cache work?' }), undefined);
});
test('Home, notifications and the status command agree across tasks without resurfacing parked work', () => {
  const runs = Array.from({ length: 9 }, (_, i) => review(String(i), 'No actionable findings.'));
  runs.push(review('a', 'Hold for tests'), review('b', 'Review incomplete'), { ...review('c', ''), status: 'blocked' });
  const state = { desktop: true, runs, board: { items: { c: { pause: { runId: 'c' } } } } };
  const { decisions, counts } = desktopBrief(boardView(state));
  assert.deepEqual(counts, { clear: 9, findings: 1, incomplete: 1, unknown: 0 });
  assert.equal(decisions.length, 2);
  assert.equal(attentionOf(state).count, 2);
  assert.deepEqual(briefing({ store: { state } }).rows.map(row => row.id), ['a', 'b']);
});
test('linked PR failures surface once per conversation and stale CI is ignored', () => {
  const delivery = { pushedAt: 'today', headSha: 'a', pr: { state: 'OPEN', number: 2 }, ci: { sha: 'a', state: 'failure' } };
  const run = { id: 'a', status: 'ready', linked: [{ name: 'API', delivery }, { name: 'Web', delivery }] };
  const current = () => desktopBrief(boardView({ runs: [run] })).decisions;
  assert.equal(current().length, 1);
  assert.equal(current()[0].linked.length, 2);
  delivery.headSha = 'b';
  assert.equal(current().length, 0);
});
