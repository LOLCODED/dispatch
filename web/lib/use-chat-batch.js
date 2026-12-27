import { useState } from 'react';
import { deleteProject, sharedChange } from '@/lib/chat-list';
import { preferenceNow, setPreference } from '@/lib/server-preferences';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import { looseId } from '../../src/chat-projects.mjs';

const atOnce = 6;
const send = (chat, change) => chat.shared ? api(`/api/shared/chats/${chat.shared}`, sharedChange(change)) : api(`/api/board/items/${chat.key}`, change);

async function each(chats, work) {
  const waiting = [...chats];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (waiting.length) await work(waiting.shift()); }));
}
// Back where it was filed. A chat nobody filed goes back to finding its own place.
const formerHome = chat => ({ home: chat.shared ? chat.home : chat.entry.item.home ?? null });

// One change to many chats, and the way back.
export function useChatBatch() {
  const { busy, error, setError, perform } = useAction(), [last, setLast] = useState(null);
  const run = (words, undo, work) => perform(async () => {
    try { await work(); setLast(undo && { words, undo }); } finally { window.dispatchEvent(new Event('dispatch-refresh')); }
    return true;
  });
  const settle = (chats, settled) => run(`${settled ? 'Archived' : 'Brought back'} ${chats.length === 1 ? `“${chats[0].title}”` : `${chats.length} chats`}`, () => run('', null, () => each(chats, chat => send(chat, { settled: !settled }))), () => each(chats, chat => send(chat, { settled })));
  const move = (chats, { id, name }) => run(`Moved ${chats.length === 1 ? `“${chats[0].title}”` : `${chats.length} chats`} to ${name}`, () => run('', null, () => each(chats, chat => send(chat, formerHome(chat)))), () => each(chats, chat => send(chat, { home: id })));
  function join({ into, from, chats }) {
    const before = preferenceNow('desktop.workspaces');
    return run(`“${from.name}” is part of “${into.name}” now`, () => run('', null, async () => { await setPreference('desktop.workspaces', before); await each(chats, chat => send(chat, { home: chat.shared ? from.id : chat.entry.item.home ?? from.id })); }),
      async () => { await each(chats, chat => send(chat, { home: into.id })); if (!await deleteProject(from.id)) throw new Error('The chats moved, but the empty project could not be removed.'); });
  }
  return { busy, error, setError, last, forget: () => setLast(null), settle, move, join };
}
export const loosePlace = { id: looseId, name: 'Chats' };
