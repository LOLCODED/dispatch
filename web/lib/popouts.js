import { useEffect, useRef, useState } from 'react';
import { there } from './there.mjs';

const channelName = 'tab-windows', returnMs = 400, claimMs = 250, sameMomentMs = 30;
const newName = () => Math.random().toString(36).slice(2);
const thisWindow = newName(), mainWindow = 'main';

const lockName = name => `tab-window-${name}`;
const without = (list, gone) => list.filter(id => !gone.includes(id));

// The window holds a lock while it is open. A message sent while closing can get lost, the lock is always released.
const untilClosed = name => navigator.locks?.request(lockName(name), () => {});

export const tabsAddress = (ids, scope) => `/sessions?tabs=${ids.join()}&in=${scope}`;

const size = { width: 1000, height: 700 }, underPointer = { x: 120, y: 20 };

export const dropTab = (address, { x, y }) => window.open(there(address), '_blank', `noopener,popup,width=${size.width},height=${size.height},left=${Math.round(x - underPointer.x)},top=${Math.round(y - underPointer.y)}`);

export function closePopout(id) {
  window.close();
  setTimeout(() => location.assign(`/sessions?open=${id}`), returnMs);
}

// Wayland tells no window where another one is. But the one under the pointer hears of it the moment a drag ends.
let pointer = { at: 0 };
const watchPointer = event => { pointer = { at: Date.now(), x: event.clientX, y: event.clientY }; };
if (globalThis.window) for (const type of ['pointerover', 'pointermove']) window.addEventListener(type, watchPointer, true);

async function droppedHere(at) {
  for (const until = at + claimMs - sameMomentMs; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 10))) if (pointer.at >= at - sameMomentMs) return pointer;
  return null;
}

function useOtherWindows(line, on) {
  const [windows, setWindows] = useState(() => new Map()), watched = useRef(new Set());
  const change = edit => setWindows(current => { const next = new Map(current); edit(next); return next; });
  const forget = name => { watched.current.delete(name); change(next => next.delete(name)); };
  const leave = (ids, to) => change(next => next.forEach((held, name) => { if (name !== to) next.set(name, without(held, ids)); }));
  function hear(data) {
    if (data.closed) forget(data.closed);
    if (data.moved) { leave(data.moved, data.to); on.current.moved(data.moved, data.to); }
    if (!data.opened) return;
    change(next => next.set(data.opened, data.ids));
    if (watched.current.has(data.opened)) return;
    watched.current.add(data.opened);
    untilClosed(data.opened)?.then(() => forget(data.opened));
  }
  return { popped: new Set([...windows.values()].flat()), hear, leave };
}

function useOwnTabs(line, held) {
  const own = useRef(held), out = held !== null;
  own.current = held;
  const announce = () => { if (own.current) line.current?.postMessage({ opened: thisWindow, ids: own.current }); };
  useEffect(() => {
    if (!out) return;
    const gone = () => line.current?.postMessage({ closed: thisWindow });
    const release = new AbortController(), open = new Promise(resolve => release.signal.addEventListener('abort', resolve));
    const arrive = () => { line.current?.postMessage({ moved: own.current, to: thisWindow }); announce(); };
    if (navigator.locks) navigator.locks.request(lockName(thisWindow), () => { arrive(); return open; }); else arrive();
    window.addEventListener('pagehide', gone);
    return () => { release.abort(); gone(); window.removeEventListener('pagehide', gone); };
  }, [out]);
  useEffect(announce, [held?.join()]);
  return announce;
}

// The next refresh can take seconds, and until then an ended terminal would come back as a tab in another window.
export function useEndedTerminals() {
  const [ended, setEnded] = useState([]), line = useRef(null);
  const add = ids => setEnded(before => [...before, ...ids]);
  useEffect(() => {
    const channel = line.current = new BroadcastChannel(`${channelName}-ended`);
    channel.onmessage = ({ data }) => add(data);
    return () => channel.close();
  }, []);
  return [ended, ids => { add(ids); line.current?.postMessage(ids); }];
}

// Every tab is in one window. Windows tell each other what they hold, and what moves; nothing is stored.
// `held` lists the terminals of a popped out window and is null in the main one.
export function useTabWindows({ scope, held, accepts, taken, lost, returned }) {
  const line = useRef(null), offers = useRef(new Map()), on = useRef({});
  on.current = { moved: (ids, to) => { if (held && to !== thisWindow) lost(ids); if (!held && to === mainWindow) returned(ids); } };
  const { popped, hear, leave } = useOtherWindows(line, on), receive = useRef(null);
  useEffect(() => {
    const channel = line.current = new BroadcastChannel(channelName);
    channel.onmessage = ({ data }) => receive.current(data);
    channel.postMessage({ who: true });
    return () => channel.close();
  }, []);
  const announce = useOwnTabs(line, held);
  const claim = ids => { leave(ids, thisWindow); line.current?.postMessage({ moved: ids, to: thisWindow }); };
  receive.current = async data => {
    hear(data);
    if (data.who) announce();
    if (data.claimed) offers.current.get(data.claimed)?.(true);
    const place = data.offer && accepts && data.scope === scope && await droppedHere(data.at);
    if (!place) return;
    line.current?.postMessage({ claimed: data.offer });
    claim(data.ids);
    taken(data, place);
  };
  function offer(ids, groups) {
    if (!held && !popped.size) return Promise.resolve(false);
    const id = newName();
    return new Promise(resolve => {
      const answer = found => { offers.current.delete(id); resolve(found); };
      offers.current.set(id, answer);
      line.current?.postMessage({ offer: id, at: Date.now(), scope, ids, groups });
      setTimeout(answer, claimMs + sameMomentMs, false);
    });
  }
  const giveBack = ids => { line.current?.postMessage({ moved: ids, to: mainWindow }); lost(ids); };
  return { popped, claim, offer, giveBack };
}
