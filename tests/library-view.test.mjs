import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryView, needOf, needText } from '../web/lib/library.mjs';

const items = Array.from({ length: 240 }, (_, index) => ({ id: String(index), name: index % 20 ? `tool-${index}` : `music-${index}`, remote: `example.com/team/${index}`, project: index < 5 ? 'here' : null, needs: index < 6 ? { kind: 'push', count: 1 } : null }));

test('hundreds of repositories show only what needs someone and the latest few', () => {
  const view = libraryView(items);
  assert.deepEqual([view.needs.length, view.rows.length, view.more], [4, 8, 228]);
  assert.deepEqual(libraryView(items, { filter: 'needs' }).needs.length, 6);
  assert.deepEqual(libraryView(items, { filter: 'here' }).rows.length, 5);
});

test('a search finds any of them and says how many more there are', () => {
  const view = libraryView(items, { query: ' MUSIC ' });
  assert.deepEqual([view.needs.length, view.rows.length, view.more], [1, 11, 0]);
  assert.deepEqual(libraryView(items, { query: 'tool' }).rows.length, 12);
  assert.deepEqual(libraryView(items, { query: 'nothing here' }), { needs: [], rows: [], more: 0 });
});

test('a copy in progress asks for nothing, and one that failed asks to try again', () => {
  const needs = { kind: 'home' };
  assert.equal(needOf({ needs, job: { state: 'cloning' } }), null);
  assert.deepEqual(needText(needOf({ needs, job: { state: 'failed', problem: 'No access.' } })), { text: 'Could not be copied', action: 'Try again' });
  assert.deepEqual([needText(needs, { name: 'Shed' }).action, needText({ kind: 'push', count: 3 }).text], ['Put on Shed', '3 changes to push']);
});
