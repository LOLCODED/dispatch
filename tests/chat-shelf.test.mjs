import assert from 'node:assert/strict';
import test from 'node:test';
import { byPeriod, findChats, firstPeriods, markOf, tidyUps, withQuiet } from '../web/lib/chat-shelf.mjs';

const now = new Date(2028, 11, 27, 12), daysAgo = days => new Date(now - days * 86_400_000).toISOString();
const chat = (key, days, fields = {}) => ({ key, title: key, home: 'chats', repositories: [], entry: { state: 'review', item: {}, latest: { id: key, finishedAt: daysAgo(days) } }, ...fields });
const project = (id, days, fields = {}) => ({ id, name: id, chats: [], done: [], projectIds: [id], lastAt: days === null ? undefined : now - days * 86_400_000, ...fields });

test('chats are under days first and months later', () => {
  const periods = byPeriod([chat('old', 700), chat('now', 0), chat('week', 4), chat('yesterday', 1), chat('month', 20), chat('older', 701)], now);
  assert.deepEqual(periods.map(({ name, chats }) => [name, chats.map(item => item.key)]), [['Today', ['now']], ['Yesterday', ['yesterday']], ['Last 7 days', ['week']], ['Last 30 days', ['month']], ['January 2027', ['old', 'older']]]);
  assert.deepEqual(firstPeriods(periods, 5).at(-1), { name: 'January 2027', chats: [periods.at(-1).chats[0]], count: 2 });
});

test('a project nobody used for a month steps aside, unless something in it waits or few are left', () => {
  const busy = Array.from({ length: 5 }, (_, index) => project(`p${index}`, index)), waits = project('waits', 90, { chats: [chat('x', 90, { needs: true })] });
  const { shown, quiet } = withQuiet([...busy, project('still', 60), waits, project('new', null)], now.getTime());
  assert.deepEqual([shown.map(item => item.id), quiet.map(item => item.id)], [['p0', 'p1', 'p2', 'p3', 'p4', 'waits', 'new'], ['still']]);
  assert.equal(withQuiet([project('a', 90), project('b', 400)], now.getTime()).quiet.length, 0);
  assert.equal(markOf(waits.chats), 'needs');
});

test('only finished chats that were quiet for three months are offered for archiving', () => {
  const still = Array.from({ length: 10 }, (_, index) => chat(`s${index}`, 100)), kept = [chat('recent', 10), chat('pinned', 100, { pinned: true }), chat('unread', 100, { fresh: true }), chat('gone', 100, { settled: true }), chat('parked', 100, { parkedUntil: 'work' }), chat('open', 100, { entry: { ...chat('open', 100).entry, state: 'awaiting' } })];
  assert.deepEqual(tidyUps({ rows: [...still, ...kept], projects: [] }, now.getTime()).map(item => [item.kind, item.chats.length]), [['archive', 10]]);
  assert.deepEqual(tidyUps({ rows: still.slice(1), projects: [] }, now.getTime()), []);
});

test('two projects of the same repositories are offered to be one', () => {
  const big = project('big', 1, { projectIds: ['a', 'b'], chats: [chat('1', 1), chat('2', 1)] }), small = project('small', 1, { projectIds: ['b', 'a'], done: [chat('3', 1)] });
  const [join] = tidyUps({ rows: [], projects: [small, big, project('other', 1), project('empty', 1, { projectIds: [] }), project('bare', 1, { projectIds: [] })] }, now.getTime());
  assert.deepEqual([join.kind, join.into.id, join.from.id, join.chats.length], ['join', 'big', 'small', 1]);
});

test('chats are found by name, project, device and archive', () => {
  const rows = [chat('Invoices', 1, { home: 'billing' }), chat('Routers', 1, { device: 'Shed' }), chat('Old one', 9, { settled: true })], keys = change => findChats(rows, change, row => row.home === 'billing' ? ['Billing'] : []).map(row => row.key);
  assert.deepEqual([keys({ query: 'billing' }), keys({ project: 'chats' }), keys({ device: 'Shed' }), keys({ archived: true }), keys({ only: new Set(['Routers']) })], [['Invoices'], ['Routers', 'Old one'], ['Routers'], ['Old one'], ['Routers']]);
});
