import test from 'node:test';
import assert from 'node:assert/strict';
import { attentionOf, attentionTitle, attentionIcon, newAskKind, newNotice } from '../web/lib/attention.mjs';

const run = (id, status) => ({ id, title: id, mode: 'live', status, createdAt: '2026-09-30T10:00:00Z' });

test('counts decisions apart from reviews', () => {
  const { count, decisions } = attentionOf({ runs: [run('a', 'blocked'), run('c', 'ready'), run('e', 'ready')] });
  assert.deepEqual({ count, decisions }, { count: 3, decisions: 1 });
});

test('the tab title names the one that waits and counts several', () => {
  const title = (runs, state = {}) => attentionTitle('dispatch · Local agent workspace', attentionOf({ runs, ...state }));
  assert.equal(title([]), 'dispatch · Local agent workspace');
  assert.equal(title([run('c', 'ready'), run('e', 'ready')]), '2 to review · dispatch');
  assert.equal(title([run('Fix sign in', 'blocked'), run('c', 'ready')]), 'Fix sign in needs you · dispatch');
  assert.equal(title([run('a', 'blocked'), run('b', 'failed')]), '2 need you · dispatch');
  assert.equal(title([run('a', 'blocked')], { desktop: true, board: { items: { a: { title: 'Renamed chat' } } } }), 'Renamed chat needs you · dispatch');
});

test('a notification opens the chat that started waiting, or home for several', () => {
  const chats = [{ id: 'one', chat: 'c1', title: 'Update prices', state: 'sent', progress: { phase: 'blocked' } }];
  const now = attentionOf({ desktop: true, runs: [run('a', 'blocked')], devices: { chats } }), before = new Set(['decision:a:a']);
  assert.equal(newNotice(null, now.asks, now), null);
  assert.equal(newNotice(now.asks, now.asks, now), null);
  assert.deepEqual(newNotice(before, now.asks, now), { body: 'Update prices', tag: 'decision:device-one:blocked', href: '/shared/c1' });
  assert.deepEqual(newNotice(new Set(), now.asks, now), { body: 'a and 1 more', tag: 'decision:a:a', href: '/' });
});

test('a new decision outranks a new review for the ping', () => {
  const before = new Set(['review:c:c']);
  assert.equal(newAskKind(null, new Set(['decision:a:a'])), null);
  assert.equal(newAskKind(before, before), null);
  assert.equal(newAskKind(before, new Set([...before, 'review:e:e'])), 'review');
  assert.equal(newAskKind(before, new Set([...before, 'review:e:e', 'decision:a:a'])), 'decision');
});

test('the favicon becomes the number of decisions and stays plain without any', () => {
  const href = 'data:image/svg+xml,%3Csvg%3E%3Crect/%3E%3C/svg%3E', svg = count => decodeURIComponent(attentionIcon(href, count));
  assert.equal(attentionIcon(href, 0), href);
  assert.match(svg(3), />3<\/text><\/svg>$/);
  assert.match(svg(12), />9\+<\/text><\/svg>$/);
  assert.match(decodeURIComponent(attentionIcon(href, 3, true)), /fill='#fff'\/><text.*fill='#e5484d'>3</);
  assert.equal(svg(3).match(/<\/svg>/g).length, 1);
});
