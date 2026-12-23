import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalLink } from '../web/lib/terminal-links.mjs';

const frame = (cols, ...rows) => ({ cols, spans: rows.map((text, row) => [row, 0, text.padEnd(cols)]) });

test('a sign-in link is found whole, even when it wraps', () => {
  const url = 'https://sign-in.example.test/authorize?state=abcdefghijkl';
  assert.equal(terminalLink(frame(80, 'Visit:', url, 'Paste code here >')), url);
  assert.equal(terminalLink(frame(20, 'Visit:', url.slice(0, 20), url.slice(20, 40), url.slice(40), 'Paste code here >')), url);
  assert.equal(terminalLink(frame(80, `Open ${url}.`)), url);
  assert.equal(terminalLink({ cols: 80, spans: [[0, 0, 'Open '], [0, 5, url], [2, 0, 'Waiting']] }), url);
});

test('text without a secure link gives none', () => {
  assert.equal(terminalLink(frame(80, 'Opening browser', 'http://127.0.0.1:1455')), null);
  assert.equal(terminalLink(), null);
});
