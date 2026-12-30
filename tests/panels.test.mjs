import test from 'node:test';
import assert from 'node:assert/strict';
import { leadingView, orderPanels, panelOf, savedPanels, viewsIn } from '../web/lib/panels.mjs';

test('views share a panel, and anything else is its own panel', () => {
  assert.equal(panelOf('checks'), 'changes'); assert.equal(panelOf('subchats'), 'live'); assert.equal(panelOf('extension/a/b'), 'extension/a/b');
  assert.deepEqual(orderPanels(['chat', 'changes', 'live'], ['diff', 'checks', 'terminal', 'browser', 'chat']), ['chat', 'changes', 'live', 'terminal']);
  assert.deepEqual(viewsIn('changes', ['checks', 'chat', 'diff']), ['diff', 'checks']);
});

test('a layout saved with the old panels keeps its places', () => {
  assert.deepEqual(savedPanels(['checks', 'chat', 'diff', 'files', 'browser', 'widget', 'activity', 'backend', 'extension/a/b']), ['changes', 'chat', 'live', 'extension/a/b']);
});

test('the walkthrough leads a review until another view is picked during it', () => {
  const changes = { panel: 'changes', views: ['walkthrough', 'diff', 'checks'], lead: 'diff' };
  assert.equal(leadingView(changes), 'diff');
  assert.equal(leadingView({ ...changes, picked: { view: 'checks', during: null } }), 'checks');
  assert.equal(leadingView({ ...changes, reviewing: 'run', picked: { view: 'checks', during: null } }), 'walkthrough');
  assert.equal(leadingView({ ...changes, reviewing: 'run', picked: { view: 'checks', during: 'run' } }), 'checks');
});

test('a picked view that is gone gives way to one that is there', () => {
  assert.equal(leadingView({ panel: 'live', views: ['widget'], picked: { view: 'browser' } }), 'widget');
  assert.equal(leadingView({ panel: 'live', views: ['chat'] }), null);
});
