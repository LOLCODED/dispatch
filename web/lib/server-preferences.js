import { useSyncExternalStore } from 'react';
import { cacheText, fromCache, preferenceSpecs } from '../../src/preferences.mjs';

// Personal settings live on the dispatch server so a task or the CLI can change them; this keeps a browser cache
// so the first paint uses the last known value, and follows the server on every workspace refresh.
const cached = key => { try { return localStorage.getItem(key); } catch { return null; } };
const cache = (key, text) => { try { localStorage.setItem(key, text); } catch { /* Storage can be unavailable; the server keeps the value. */ } };
// Browsers refuse more than 64 KB in requests that may outlive their page.
const outlivesPage = 20_000;
function send(key, value) {
  const body = JSON.stringify({ key, value });
  return fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: body.length < outlivesPage });
}
const values = Object.fromEntries(Object.entries(preferenceSpecs).map(([key, spec]) => [key, fromCache(key, cached(spec.cache)) ?? spec.default]));
const listeners = new Set(), pending = new Map(), saved = new Map();
let moment = 0;
let migrated = false;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function store(key, value) {
  if (same(values[key], value)) return false;
  values[key] = value;
  cache(preferenceSpecs[key].cache, cacheText(key, value));
  return true;
}
const emit = () => listeners.forEach(listener => listener());
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const usePreference = key => useSyncExternalStore(subscribe, () => values[key], () => values[key]);
export const preferenceNow = key => values[key];

export function setPreference(key, value) {
  if (store(key, value)) emit();
  // Serialize writes per key. A slow resize must never overwrite a later split.
  const write = (pending.get(key) ?? Promise.resolve()).then(() => send(key, value)).then(response => response.ok, () => false);
  pending.set(key, write);
  write.finally(() => { saved.set(key, moment += 1); if (pending.get(key) === write) pending.delete(key); });
  return write;
}

// A window that closes takes its unfinished writes with it.
export const preferencesSaved = () => Promise.all(pending.values());

// Another page of this app, such as the one around a chat's frame, changed a setting.
globalThis.window?.addEventListener('storage', event => {
  const key = Object.keys(preferenceSpecs).find(item => preferenceSpecs[item].cache === event.key), value = key && fromCache(key, event.newValue);
  if (key && !pending.has(key) && !same(values[key], value ?? preferenceSpecs[key].default)) { values[key] = value ?? preferenceSpecs[key].default; emit(); }
});

// The first refresh after this change moves what this browser had saved to the server once, for anything the install never stored.
// Marks when a refresh was asked for. What was saved after that is newer than its answer.
export const refreshStarted = () => moment;
export function receivePreferences(server, asked = moment) {
  if (!server?.values) return;
  if (!migrated) {
    migrated = true;
    for (const key of server.unset ?? []) if (!same(values[key], preferenceSpecs[key].default)) setPreference(key, values[key]);
  }
  let changed = false;
  for (const [key, value] of Object.entries(server.values)) if (preferenceSpecs[key] && !pending.has(key) && !(saved.get(key) > asked) && !(server.unset ?? []).includes(key)) changed = store(key, value) || changed;
  if (changed) emit();
}
