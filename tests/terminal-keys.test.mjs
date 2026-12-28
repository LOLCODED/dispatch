import test from 'node:test';
import assert from 'node:assert/strict';
import { fromBase64, joinPieces } from '../web/lib/terminal-copy.mjs';
import { scrollTo, terminalInput } from '../web/lib/terminal-keys.mjs';

const press = (key, more = {}, options) => terminalInput({ key, ...more }, options), ctrl = { ctrlKey: true }, alt = { altKey: true }, shift = { shiftKey: true }, meta = { metaKey: true };

test('words and lines are edited as in other terminals', () => {
  assert.deepEqual([press('Backspace'), press('Backspace', ctrl), press('Backspace', alt), press('Delete', ctrl), press('Delete')], ['\x7f', '\x17', '\x1b\x7f', '\x1bd', '\x1b[3~']);
  assert.deepEqual([press('ArrowLeft', ctrl), press('ArrowRight', { ...ctrl, ...shift }), press('ArrowUp', alt), press('Home', ctrl)], ['\x1b[1;5D', '\x1b[1;6C', '\x1b[1;3A', '\x1b[1;5H']);
  assert.deepEqual([press('ArrowUp'), press('ArrowUp', {}, { application: true }), press('End', {}, { application: true })], ['\x1b[A', '\x1bOA', '\x1bOF']);
  assert.deepEqual([press('Tab'), press('Tab', shift), press('Escape')], ['\t', '\x1b[Z', '\x1b']);
  assert.deepEqual([press('F1'), press('F5'), press('F12', shift), press('F2', ctrl), press('Insert')], ['\x1bOP', '\x1b[15~', '\x1b[24;2~', '\x1b[1;5Q', '\x1b[2~']);
});

test('Shift+Enter is a new line for an agent and Enter for a shell', () => {
  assert.deepEqual([press('Enter'), press('Enter', shift), press('Enter', shift, { newline: true }), press('Enter', alt)], ['\r', '\r', '\x1b\r', '\x1b\r']);
});

test('Control and Alt make the usual characters, and AltGr writes its own', () => {
  assert.deepEqual([press('c', ctrl), press('D', ctrl), press(' ', ctrl), press('/', ctrl), press('_', { ...ctrl, ...shift }), press('\\', ctrl)], ['\x03', '\x04', '\0', '\x1f', '\x1f', '\x1c']);
  assert.deepEqual([press('b', alt), press('.', alt), press('é'), press('a', { ...ctrl, ...alt })], ['\x1bb', '\x1b.', 'é', '\x1b\x01']);
  assert.equal(terminalInput({ key: '@', ...ctrl, ...alt, getModifierState: name => name === 'AltGraph' }), '@');
  for (const [key, more] of [['=', ctrl], ['-', ctrl], ['0', ctrl], ['k', ctrl], [']', ctrl], ['v', meta], ['Shift', shift], ['Dead', {}]]) assert.equal(press(key, more), null, key);
});

test('a Mac keeps its own keys', () => {
  const mac = { mac: true };
  assert.deepEqual([press('Backspace', meta, mac), press('ArrowLeft', meta, mac), press('ArrowRight', meta, mac), press('ArrowLeft', alt, mac), press('Backspace', alt, mac)], ['\x15', '\x01', '\x05', '\x1bb', '\x1b\x7f']);
  assert.equal(press('©', alt, mac), '©'); assert.equal(press('c', meta, mac), null);
});

test('Shift reads back through what scrolled away, but not in a full-screen program', () => {
  const at = (key, frame, more = shift) => scrollTo({ key, ...more }, { rows: 24, scroll: 30, ...frame });
  assert.deepEqual([at('PageUp'), at('PageDown'), at('PageDown', { scroll: 5 }), at('End')], [53, 7, 0, 0]);
  assert.equal(at('PageUp', { alternate: true }), null); assert.equal(at('PageUp', {}, {}), null); assert.equal(at('a'), null);
});

test('copied text has the lines of the screen, not one for each colour', () => {
  assert.equal(joinPieces([{ row: 4, col: 6, text: 'main' }, { row: 4, col: 2, text: 'on ' }, { row: 6, col: 2, text: 'two  ' }]), 'on  main\n\n  two');
  assert.equal(joinPieces([]), ''); assert.equal(fromBase64('aMOpIOKckw=='), 'hé ✓');
});
