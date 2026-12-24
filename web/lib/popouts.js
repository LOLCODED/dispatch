import { useEffect, useRef, useState } from 'react';

const channelName = 'popped-terminals', returnMs = 400;

// Which terminals are in a window of their own. Windows of one app tell each other, so nothing is stored.
const lockName = id => `popped-terminal-${id}`;

// The window holds a lock while it is open. A message sent while closing can get lost, the lock is always released.
const untilClosed = id => navigator.locks?.request(lockName(id), () => {});

export function usePopouts() {
  const [popped, setPopped] = useState(() => new Set()), channel = useRef(null);
  const mark = (id, out) => setPopped(current => { const next = new Set(current); if (out) next.add(id); else next.delete(id); return next; });
  useEffect(() => {
    const line = channel.current = new BroadcastChannel(channelName);
    line.onmessage = ({ data }) => { if (data.opened) { mark(data.opened, true); untilClosed(data.opened)?.then(() => mark(data.opened, false)); } if (data.closed) mark(data.closed, false); };
    line.postMessage({ who: true });
    return () => line.close();
  }, []);
  return { popped, bringBack: id => { channel.current?.postMessage({ back: id }); mark(id, false); } };
}

export function closePopout(id) {
  window.close();
  setTimeout(() => location.assign(`/sessions?open=${id}`), returnMs);
}

export function usePoppedOut(id) {
  useEffect(() => {
    if (!id) return;
    const line = new BroadcastChannel(channelName), here = () => line.postMessage({ opened: id }), gone = () => line.postMessage({ closed: id });
    line.onmessage = ({ data }) => { if (data.who) here(); if (data.back === id) closePopout(id); };
    const release = new AbortController(), open = new Promise(resolve => release.signal.addEventListener('abort', resolve));
    if (navigator.locks) navigator.locks.request(lockName(id), () => { here(); return open; }); else here();
    window.addEventListener('pagehide', gone);
    return () => { release.abort(); gone(); window.removeEventListener('pagehide', gone); line.close(); };
  }, [id]);
}
