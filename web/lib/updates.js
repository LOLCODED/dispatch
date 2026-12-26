import { useMemo } from 'react';
import { refresh, useDevices } from '@/lib/devices';
import { readyRows, updateView } from '@/lib/update-view.mjs';
import { draftChat } from '@/lib/starters';
import { api, preference, savePreference } from '@/lib/workspace';

export function useUpdates() {
  const { self, servers, updating, server } = useDevices();
  return useMemo(() => updateView({ self, servers, updating, server }), [self, servers, updating, server]);
}
export async function changeUpdate(input) { const result = await api('/api/devices/update', input); refresh(); return result; }
const request = (rows, extra) => changeUpdate({ action: 'start', origins: rows.filter(({ own }) => !own).map(({ origin }) => origin), self: rows.some(({ own }) => own), ...extra });
export const startUpdate = view => request(readyRows(view));
export const stopChats = ({ rows }) => request(rows.filter(({ state }) => state === 'waiting'), { now: true });
export async function cancelUpdate({ rows }) {
  for (const { origin, state } of [...rows].reverse()) if (['next', 'waiting', 'downloading'].includes(state)) await changeUpdate({ action: 'cancel', origin });
}

// The window opens again after this device restarted, once, to say how it went.
const toldKey = 'dispatch-update-told', outcome = ({ update }) => ['done', 'failed'].includes(update.phase) && update.at ? `${update.phase}-${update.at}` : null;
export const untold = view => Boolean(view.own && outcome(view.own) && preference(toldKey) !== outcome(view.own));
export const tell = view => { if (view.own && outcome(view.own)) savePreference(toldKey, outcome(view.own)); };

export function askWhy({ rows, newest }) {
  const { name, problem, update } = rows.find(({ state }) => state === 'failed');
  draftChat({ prompt: `dispatch could not update ${name}${newest ? ` to ${newest.name}` : ''}, so it is still on ${update.name}. It said: ${problem}\n\nFind out why from its logs, and tell me in plain words what to do. Do not change anything yet.` });
}
