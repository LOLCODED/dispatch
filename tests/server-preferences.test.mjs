import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preferenceNow, preferencesSaved, receivePreferences, refreshStarted, setPreference } from '../web/lib/server-preferences.js';

const key = 'appearance.theme', from = value => ({ values: { [key]: value }, unset: [] });

test('a refresh asked for before a change does not bring the old value back', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => { sent.push(options); return { ok: true }; });
  const before = refreshStarted();
  setPreference(key, 'dark');
  await preferencesSaved();
  receivePreferences(from('light'), before);
  assert.equal(preferenceNow(key), 'dark');
  receivePreferences(from('light'), refreshStarted());
  assert.equal(preferenceNow(key), 'light', 'a later refresh is followed');
  assert.equal(sent[0].keepalive, true, 'a reload does not cancel the save');
});

test('a save too large to outlive its page is still sent', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => { sent.push(options); return { ok: true }; });
  setPreference('desktop.projectOrder', Array.from({ length: 3000 }, (_, index) => `project-with-a-long-name-${index}`));
  await preferencesSaved();
  assert.equal(sent[0].keepalive, false);
});
