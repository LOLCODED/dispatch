import { useEffect, useRef, useState } from 'react';
import { there } from './there.mjs';

const channelName = 'popped-terminals', returnMs = 400;
const thisWindow = Math.random().toString(36).slice(2);

const lockName = name => `popped-window-${name}`;

// The window holds a lock while it is open. A message sent while closing can get lost, the lock is always released.
const untilClosed = name => navigator.locks?.request(lockName(name), () => {});

// Which terminals are in a window of their own. Windows of one app tell each other, so nothing is stored.
export function usePopouts() {
  const [windows, setWindows] = useState(() => new Map()), channel = useRef(null);
  const change = edit => setWindows(current => { const next = new Map(current); edit(next); return next; });
  useEffect(() => {
    const line = channel.current = new BroadcastChannel(channelName), watched = new Set();
    const forget = name => { watched.delete(name); change(next => next.delete(name)); };
    line.onmessage = ({ data }) => {
      if (data.closed) forget(data.closed);
      if (!data.opened) return;
      change(next => next.set(data.opened, data.ids));
      if (watched.has(data.opened)) return;
      watched.add(data.opened);
      untilClosed(data.opened)?.then(() => forget(data.opened));
    };
    line.postMessage({ who: true });
    return () => line.close();
  }, []);
  const bringBack = id => {
    channel.current?.postMessage({ back: id });
    change(next => { for (const [name, ids] of next) if (ids.includes(id)) next.delete(name); });
  };
  return { popped: new Set([...windows.values()].flat()), bringBack };
}

export const tabAddress = (id, scope) => `/sessions?tab=${id}&in=${scope}`;

const size = { width: 1000, height: 700 }, underPointer = { x: 120, y: 20 };

export const dropTab = (address, { x, y }) => window.open(there(address), '_blank', `noopener,popup,width=${size.width},height=${size.height},left=${Math.round(x - underPointer.x)},top=${Math.round(y - underPointer.y)}`);

export function closePopout(id) {
  window.close();
  setTimeout(() => location.assign(`/sessions?open=${id}`), returnMs);
}

export function usePoppedOut(ids) {
  const held = useRef(ids), out = ids.length > 0, announce = useRef(() => {});
  held.current = ids;
  useEffect(() => {
    if (!out) return;
    const line = new BroadcastChannel(channelName), gone = () => line.postMessage({ closed: thisWindow });
    const here = announce.current = () => line.postMessage({ opened: thisWindow, ids: held.current });
    line.onmessage = ({ data }) => { if (data.who) here(); if (held.current.includes(data.back)) closePopout(data.back); };
    const release = new AbortController(), open = new Promise(resolve => release.signal.addEventListener('abort', resolve));
    if (navigator.locks) navigator.locks.request(lockName(thisWindow), () => { here(); return open; }); else here();
    window.addEventListener('pagehide', gone);
    return () => { announce.current = () => {}; release.abort(); gone(); window.removeEventListener('pagehide', gone); line.close(); };
  }, [out]);
  useEffect(() => announce.current(), [ids.join()]);
}
