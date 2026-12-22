import test from 'node:test';
import assert from 'node:assert/strict';
import { newAskTitle } from '../web/lib/attention.mjs';
import { appShortcut, appShortcutLabel, isMac, profileName, searchShortcutLabel } from '../web/lib/shell.mjs';

test('app shortcuts use Command on a Mac and Ctrl+Shift elsewhere', () => {
  const press = held => ({ key: 'T', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...held });
  assert.equal(appShortcut(press({ metaKey: true }), 't', true), true);
  assert.equal(appShortcut(press({ ctrlKey: true, shiftKey: true }), 't', false), true);
  assert.equal(appShortcut(press({ ctrlKey: true }), 't', false), false);
  assert.equal(appShortcut(press({ ctrlKey: true, shiftKey: true }), 't', true), false);
  assert.deepEqual([appShortcutLabel('T', true), appShortcutLabel('T', false), searchShortcutLabel(false)], ['⌘T', 'Ctrl+Shift+T', 'Ctrl K']);
  assert.deepEqual(['MacIntel', 'Linux x86_64', ''].map(isMac), [true, false, false]);
});

test('the profile name comes from whichever app surrounds the page', t => {
  t.after(() => { delete globalThis.window; });
  assert.equal(profileName(), undefined);
  globalThis.window = { dispatchProfile: 'Mac' };
  assert.equal(profileName(), 'Mac');
  globalThis.window.dispatchShell = { profileName: () => 'Linux' };
  assert.equal(profileName(), 'Linux');
});

test('an alert names the chat that started waiting', () => {
  const titles = new Map([['a', 'Fix sign in'], ['b', 'Sync playlists']]);
  assert.equal(newAskTitle(null, new Set(['a']), titles), '');
  assert.equal(newAskTitle(new Set(['a']), new Set(['a']), titles), '');
  assert.equal(newAskTitle(new Set(['a']), new Set(['a', 'b']), titles), 'Sync playlists');
  assert.equal(newAskTitle(new Set(), new Set(['a', 'b']), titles), 'Fix sign in and 1 more');
});
