import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chatSections } from '../src/chat-projects.mjs';
import { redact } from '../src/redact.mjs';
import { normalizeRemote, shareable } from '../src/sync/collect.mjs';
import { accepts, RecordStore, validRecord } from '../src/sync/records.mjs';
import { buildThreads, transcript } from '../src/sync/threads.mjs';

const turn = (id, previous, device, minute, extra = {}) => ({ kind: 'turn', id, device, deviceName: device, at: 1, body: { chat: 'a1', previous, title: `Turn ${id}`, request: id, answer: '', status: 'ready', repositories: [], files: [],
  createdAt: `2026-01-01T00:${String(minute).padStart(2, '0')}:00Z`, finishedAt: `2026-01-01T00:${String(minute).padStart(2, '0')}:30Z`, ...extra } });

test('one repository matches however its remote is written', () => {
  for (const remote of ['git@example.com:Team/App.git', 'https://user:token@example.com/team/app', 'ssh://git@example.com:22/team/app.git', 'https://example.com/team/app/'])
    assert.equal(normalizeRemote(remote), 'example.com/team/app');
  for (const local of ['/srv/app.git', '../app', '', null]) assert.equal(normalizeRemote(local), null);
});

test('a turn changes only on its own device and a chat goes to the latest change', () => {
  const mine = turn('b1', null, 'one', 1);
  assert.equal(accepts(null, mine), true);
  assert.equal(accepts(mine, { ...mine, at: 9, device: 'two' }), false);
  assert.equal(accepts(mine, { ...mine, at: 9 }), true);
  const chat = { kind: 'chat', id: 'a1', device: 'one', at: 5, body: {} };
  assert.equal(accepts(chat, { ...chat, device: 'two', at: 4 }), false);
  assert.notEqual(accepts(chat, { ...chat, device: 'two' }), accepts({ ...chat, device: 'two' }, chat));
});

test('malformed records are refused', () => {
  assert.equal(validRecord(turn('b1', null, 'one', 1)), true);
  for (const bad of [null, {}, { ...turn('b1', null, 'one', 1), kind: 'file' }, { ...turn('../x', null, 'one', 1) }, turn('b1', null, 'one', 1, { chat: '' }), turn('b1', null, 'one', 1, { answer: 'x'.repeat(130_000) })]) assert.ok(!validRecord(bad));
});

test('stored records wait until sent, and a change moves them past every reader', () => {
  const store = new RecordStore(new DatabaseSync(':memory:')), first = turn('b1', null, 'one', 1);
  store.put(first, { unsent: true });
  store.put(turn('b2', 'b1', 'one', 2), { unsent: true });
  const waiting = store.unsent(10), [, last] = waiting;
  store.put({ ...first, at: 2 }, { unsent: true });
  store.markSent(waiting);
  assert.deepEqual(store.unsent(10).map(item => [item.id, item.at]), [['b1', 2]]);
  assert.deepEqual(store.since(last.seq, 10).map(item => item.id), ['b1']);
  assert.equal(store.eraseDevice('one'), 2);
});

test('replies from two devices to one turn split into the same linked fork everywhere', () => {
  const records = [turn('b1', null, 'one', 1), turn('b2', 'b1', 'one', 2), turn('b3', 'b2', 'two', 4), turn('b4', 'b2', 'one', 3), turn('b5', 'b3', 'two', 5)];
  const threads = buildThreads(records), [main, fork] = threads;
  assert.deepEqual(buildThreads([...records].reverse()).sort((a, b) => a.id < b.id ? -1 : 1), [...threads].sort((a, b) => a.id < b.id ? -1 : 1));
  assert.deepEqual([main.id, main.turnIds, main.forkOf], ['a1', ['b1', 'b2', 'b4'], null]);
  assert.deepEqual([fork.id, fork.turnIds, fork.forkOf], ['b3', ['b3', 'b5'], 'a1']);
  assert.equal(fork.title, 'Turn b3 (two)');
  assert.deepEqual(transcript(records, fork).map(item => item.id), ['b1', 'b2', 'b3', 'b5']);
});

test('a chat settles when its pull request merges and returns with a new turn', () => {
  const merged = turn('b1', null, 'one', 1, { pr: { state: 'MERGED' } }), settle = { kind: 'chat', id: 'a1', body: { settled: 'b1', title: 'Named', project: null } };
  assert.equal(buildThreads([merged])[0].settled, true);
  assert.deepEqual([buildThreads([merged, settle])[0].title, buildThreads([merged, settle])[0].settled], ['Named', true]);
  assert.equal(buildThreads([merged, settle, turn('b2', 'b1', 'two', 2)])[0].settled, false);
});

test('the sidebar shows one row per chat, from whichever device replied last', () => {
  const local = id => ({ key: id, title: `Local ${id}`, state: 'review', item: {}, chain: [{ id, projectId: 'p1' }], latest: { id, finishedAt: '2026-01-01T00:01:00Z' } });
  const project = { name: 'Music', ticket: null }, records = [turn('b1', null, 'one', 1), turn('b2', 'b1', 'two', 2, { project }), { ...turn('c1', null, 'one', 3), body: { ...turn('c1', null, 'one', 3).body, chat: 'c1' } }];
  const context = { groups: [], projects: [{ id: 'p1', name: 'player' }], threads: buildThreads(records) };
  const { rows, projects } = chatSections([local('b1'), local('c1'), local('d1')], context);
  assert.deepEqual(rows.map(row => [row.href, row.device]).sort(), [['/chat/c1', undefined], ['/chat/d1', undefined], ['/shared/a1', 'two']]);
  assert.deepEqual(projects.map(section => section.name).sort(), ['Music', 'player']);
  const grouped = chatSections([local('b1')], { ...context, groups: [{ id: 'g1', name: 'music', projectIds: [] }] });
  assert.equal(grouped.rows.find(row => row.shared === 'a1').home, 'g1');
});

test('a reply being written here keeps the chat on this device', () => {
  const threads = buildThreads([turn('b1', null, 'two', 1)]);
  const writing = { key: 'e1', title: 'Reply', state: 'active', item: {}, chain: [{ id: 'e1', sharedFrom: 'b1' }], latest: { id: 'e1' } };
  assert.deepEqual(chatSections([writing], { groups: [], projects: [], threads }).rows.map(row => row.href), ['/chat/e1']);
});

test('only finished work is shared, and secrets are removed first', () => {
  const run = { mode: 'live', status: 'ready', finishedAt: 'now' };
  assert.equal(shareable(run), true);
  for (const change of [{ status: 'implementing' }, { kind: 'landing' }, { mode: 'demo' }]) assert.equal(shareable({ ...run, ...change }), false);
  assert.equal(redact('use ghp_abcdefghijklmnopqrstuvwxyz and AKIAABCDEFGHIJKLMNOP'), 'use [REDACTED] and [REDACTED]');
});

test('a chat about one repository is listed under it everywhere, and one that is worked on again is not hidden', () => {
  const at = '2026-01-01T09:00:00.000Z', body = { chat: 'a1', previous: null, title: 'Look', project: null, repositories: [{ name: 'player', remote: null }], createdAt: at, finishedAt: at, status: 'ready' };
  const threads = buildThreads([{ kind: 'turn', id: 'a1', at: 1, device: 'server', deviceName: 'Shed', body }, { kind: 'chat', id: 'a1', at: 2, body: { settled: 'a1' } }]);
  const sent = [{ id: 'a2', chat: 'a1', title: 'Look', device: 'Shed', createdAt: 5, progress: { phase: 'running', run: {} } }], context = { groups: [], projects: [], threads };
  assert.deepEqual(chatSections([], context).projects.map(section => [section.name, section.chats.length, section.done.length]), [['player', 0, 1]]);
  const [section] = chatSections([], { ...context, sent }).projects;
  assert.deepEqual([section.name, section.chats[0].working, section.chats[0].home], ['player', true, 'shared:player']);
  assert.equal(chatSections([], { ...context, sent, projects: [{ id: 'p1', name: 'player' }] }).projects[0].id, 'repo:p1');
});

test('a chat on the device that keeps the profile has the same marks as there', () => {
  const at = '2026-01-01T09:00:00.000Z', body = { chat: 'a1', previous: null, title: 'Look', project: null, repositories: [{ name: 'player', remote: null }], createdAt: at, finishedAt: at, status: 'ready' };
  const threads = buildThreads([{ kind: 'turn', id: 'a1', at: 1, device: 'server', deviceName: 'Shed', body }]), row = marks => chatSections([], { groups: [], projects: [], threads, marks }).rows[0];
  assert.deepEqual([row({ a1: 'needs' }).needs, row({ a1: 'fresh' }).fresh, row({}).needs, row({}).fresh, row({}).atHome], [true, true, false, false, true]);
});
