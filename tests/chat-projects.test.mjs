import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Board } from '../src/board.mjs';
import { boardEntries } from '../src/board-state.mjs';
import { chatSections, groupOffer } from '../src/chat-projects.mjs';
import { ticketOf } from '../src/chat-tickets.mjs';
import { Engine } from '../src/engine.mjs';
import { validPreference } from '../src/preferences.mjs';

const projects = [{ id: 'a1', name: 'player' }, { id: 'a2', name: 'api' }, { id: 'a3', name: 'infra' }, { id: 'a4', name: 'notes' }];
const music = { id: 'b1', name: 'Music', projectIds: ['a1', 'a2', 'a3'] };
let clock = Date.parse('2026-01-01T00:00:00Z');
function chat(id, repositories = [], extra = {}) {
  const at = new Date(clock += 60000).toISOString(), [projectId = 'home', ...linked] = repositories;
  return { id, mode: 'live', kind: repositories.length ? 'change' : 'answer', title: id, status: 'ready', projectId, repositories: linked.map(item => ({ projectId: item })), createdAt: at, startedAt: at, finishedAt: at, ...extra };
}
function view(runs, { groups = [], items = {}, ...rest } = {}) {
  const context = { groups, projects, homeProjectId: 'home', ...rest };
  return { context, ...chatSections(boardEntries({ runs, board: { items } }), context) };
}
const homes = result => Object.fromEntries(result.rows.map(row => [row.key, row.home]));
const offer = (result, id) => groupOffer(result.rows, id, result.context);

test('a repository outside every project groups its own chats, and chats without one stay loose', () => {
  const result = view([chat('one', ['a1']), chat('two', ['a1']), chat('question')]);
  assert.deepEqual(result.projects.map(section => [section.name, section.automatic, section.chats.map(item => item.key)]), [['player', true, ['two', 'one']]]);
  assert.deepEqual(result.loose.map(item => item.key), ['question']);
});

test('a chat across three repositories files under the one project that holds them all', () => {
  const result = view([chat('wide', ['a1', 'a2', 'a3']), chat('outside', ['a1', 'a4'])], { groups: [music] });
  assert.deepEqual(homes(result), { wide: 'b1', outside: 'chats' });
});

test('every turn of a chat counts towards the repositories it changed', () => {
  const first = chat('first', ['a1'], { supersededBy: 'second' }), second = chat('second', ['a2'], { previousRunId: 'first' });
  assert.deepEqual(view([first, second], { groups: [music] }).rows.map(row => [row.key, row.repositories, row.home]), [['first', ['player', 'api'], 'b1']]);
});

test('a repository in two projects needs the project the chat was started in', () => {
  const groups = [music, { id: 'b2', name: 'Launch', projectIds: ['a1', 'a4'] }];
  assert.deepEqual(homes(view([chat('unsure', ['a1']), chat('started', ['a1'], { workspaceId: 'b2' })], { groups })), { unsure: 'chats', started: 'b2' });
});

test('a manual move is final until its project is gone', () => {
  const runs = [chat('moved', ['a1', 'a2'])], items = { moved: { home: 'chats' } };
  assert.equal(homes(view(runs, { groups: [music], items })).moved, 'chats');
  assert.equal(homes(view(runs, { groups: [music], items: { moved: { home: 'dead' } } })).moved, 'b1');
  assert.equal(offer(view(runs, { items }), 'moved'), null);
});

test('chats that change repositories sharing no project are offered one, once', () => {
  const runs = [chat('both', ['a1', 'a2']), chat('solo', ['a1'])], result = view(runs), suggested = offer(result, 'both');
  assert.deepEqual([suggested.name, suggested.projectIds, suggested.chats], ['player + api', ['a1', 'a2'], 1]);
  assert.equal(offer(result, 'solo'), null);
  assert.equal(offer(view(runs, { dismissed: [suggested.key] }), 'both'), null);
  const accepted = view(runs, { groups: [{ id: 'b9', name: 'Both', projectIds: suggested.projectIds }] });
  assert.deepEqual(homes(accepted), { both: 'b9', solo: 'b9' });
  assert.equal(offer(accepted, 'both'), null);
});

test('two chats about one ticket are offered a group, which then beats the project they started in', () => {
  const ticket = { ticketLabel: 'AB#9999', workspaceId: 'b1' };
  const runs = [chat('due', ['a2'], { ...ticket, ticketTitle: 'Late invoices' }), chat('why', [], ticket), chat('other', ['a1'], { workspaceId: 'b1' })];
  assert.equal(offer(view(runs.slice(1), { groups: [music] }), 'why'), null);
  const suggested = offer(view(runs, { groups: [music] }), 'why');
  assert.deepEqual([suggested.kind, suggested.name, suggested.title, suggested.chats], ['ticket', 'AB#9999', 'Late invoices', 2]);
  const group = { id: 'c1', name: 'AB#9999', ticket: 'AB#9999', projectIds: [] };
  assert.deepEqual(homes(view(runs, { groups: [music, group] })), { due: 'c1', why: 'c1', other: 'b1' });
  assert.equal(homes(view([chat('nested', [], { ticketLabel: 'AB#1', workspaceId: 'c1' })], { groups: [group, { ...group, id: 'c2', ticket: 'AB#1' }] })).nested, 'c1');
});

test('projects keep the saved order, and pinned or settled chats leave their section', () => {
  const runs = [chat('one', ['a1']), chat('two', ['a4']), chat('done', ['a1']), chat('kept', ['a4'])];
  const result = view(runs, { order: ['repo:a4', 'repo:a1'], items: { done: { done: { runId: 'done' } }, kept: { pinned: true, title: 'Renamed' } } });
  assert.deepEqual(result.projects.map(section => [section.name, section.chats.map(item => item.key)]), [['notes', ['two']], ['player', ['one']]]);
  assert.deepEqual(result.pinned.map(item => item.title), ['Renamed']);
});

test('merged work settles itself, can be brought back, and a new turn reopens a settled chat', () => {
  const merged = chat('merged', ['a1'], { delivery: { pushedAt: '2026-01-01', pr: { state: 'MERGED' } } });
  assert.equal(view([merged]).rows[0].settled, true);
  assert.equal(view([merged], { items: { merged: { reopened: { runId: 'merged' } } } }).rows[0].settled, false);
  const turns = [chat('root', ['a1'], { supersededBy: 'next' }), chat('next', ['a1'], { previousRunId: 'root' })];
  assert.equal(view(turns, { items: { root: { done: { runId: 'root' } } } }).rows[0].settled, false);
});

test('only blocked or failed work needs you, and an unseen reply is marked once', () => {
  const runs = [chat('blocked', [], { status: 'blocked' }), chat('running', [], { status: 'implementing', finishedAt: null }), chat('replied')];
  const flags = result => Object.fromEntries(result.rows.map(row => [row.key, [row.needs, row.working, row.fresh]]));
  const result = view(runs, { seenFrom: '2025-12-31T00:00:00Z' });
  assert.equal(result.needs, 1);
  assert.deepEqual(flags(result), { blocked: [true, false, false], running: [false, true, false], replied: [false, false, true] });
  assert.equal(flags(view(runs, { seenFrom: '2025-12-31T00:00:00Z', items: { replied: { seenRunId: 'replied' } } })).replied[2], false);
});

test('the board stores pins, names, homes, settling and what you have seen', t => {
  const directory = mkdtempSync(join(tmpdir(), 'dispatch-chats-')), engine = new Engine({ dataDir: directory });
  t.after(async () => { await engine.shutdown(); rmSync(directory, { recursive: true, force: true }); });
  engine.runs.push({ id: 'aa', mode: 'live', status: 'ready', events: [] }, { id: 'bb', mode: 'live', status: 'implementing', events: [] });
  const board = new Board({ engine });
  assert.deepEqual(board.update('aa', { pinned: true, title: ' Short ', home: 'repo:a1', seen: true }).item, { pinned: true, title: 'Short', home: 'repo:a1', seenRunId: 'aa' });
  assert.deepEqual(board.update('aa', { pinned: false, title: null, home: null }).item, { seenRunId: 'aa' });
  assert.equal(board.update('aa', { settled: true }).item.done.runId, 'aa');
  assert.deepEqual(board.update('aa', { settled: false }).item, { seenRunId: 'aa', reopened: { runId: 'aa' } });
  assert.throws(() => board.update('bb', { settled: true }), /stopped task/);
  assert.throws(() => board.update('aa', { home: '../x' }), /Choose a project/);
  assert.throws(() => board.update('aa', { title: 'x'.repeat(161) }), /160/);
});

test('a ticket comes from the tracker, a connector that recognises a word, or a written reference', () => {
  const live = { connectors: { detect: word => { if (word === 'BAD-1') throw new Error('malformed'); return word.startsWith('https://tracker.test/') ? { ref: { id: '77' } } : /^PROJ-\d+$/.test(word) ? { ref: { id: '12' } } : null; } } };
  const label = input => ticketOf(live, { input }).ticketLabel;
  assert.equal(label('Start on AB#9999, the due date part.'), 'AB#9999');
  assert.equal(label('Look at (PROJ-12).'), 'PROJ-12');
  assert.equal(label('Read https://tracker.test/77 first'), '77');
  assert.equal(label('Compare SHA-256 and UTF-8 with BAD-1 and issue #12'), null);
  assert.deepEqual(ticketOf(live, { input: 'PROJ-12', ticket: { tracker: 'x', id: 5, reference: 'X#5', title: 'Five' } }), { ticketLabel: 'X#5', ticketTitle: 'Five' });
});

test('projects may be empty or carry a ticket, and malformed ones are refused', () => {
  assert.ok(validPreference('desktop.workspaces', [{ id: 'c1', name: 'AB#9999', projectIds: [], ticket: 'AB#9999', title: 'Late invoices' }]));
  assert.ok(!validPreference('desktop.workspaces', [{ id: 'c1', name: 'x', projectIds: [], ticket: 7 }]));
  assert.ok(!validPreference('desktop.projectOrder', [1]));
});
