import { useEffect, useRef } from 'react';
import { hold, makeRoom } from './drag';

const liftDistance = 5, edge = 28, edgeStep = 10;

function lift(header) {
  const section = header.closest('[data-section]'), scroller = section.parentElement, sections = [...scroller.querySelectorAll('[data-section]')];
  const from = sections.indexOf(section);
  return { held: hold(header, section), room: makeRoom(sections, 'y', scroller), scroller, ids: sections.map(item => item.dataset.section), from, to: from };
}

function targetAt({ scroller, room, from }, { clientX, clientY }) {
  const box = scroller.getBoundingClientRect();
  if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return from;
  if (clientY < box.top + edge) scroller.scrollBy(0, -edgeStep);
  else if (clientY > box.bottom - edge) scroller.scrollBy(0, edgeStep);
  return room.at({ y: clientY });
}

// A quick flick leaves the small heading before it is lifted, so the whole window is followed.
function follow(header, origin, onMove, onLift) {
  let drag = null;
  const listening = new AbortController(), { signal } = listening;
  const finish = drop => {
    listening.abort();
    if (!drag) return;
    drag.room.clear();
    if (drop && drag.to !== drag.from) onMove(drag.ids[drag.to]);
    drag.held.land();
  };
  const move = event => {
    const by = { x: event.clientX - origin.x, y: event.clientY - origin.y };
    if (!drag && Math.hypot(by.x, by.y) < liftDistance) return;
    if (!drag) { drag = lift(header); onLift(); }
    drag.held.move(by);
    drag.to = targetAt(drag, event);
    drag.room.show(drag.from, drag.to);
  };
  const key = event => { if (drag && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); } };
  window.addEventListener('pointermove', move, { signal });
  window.addEventListener('pointerup', () => finish(true), { signal });
  window.addEventListener('pointercancel', () => finish(false), { signal });
  window.addEventListener('keydown', key, { signal, capture: true });
  return () => finish(false);
}

export function useSectionDrag(onMove) {
  const stop = useRef(null), moved = useRef(false);
  useEffect(() => () => stop.current?.(), []);
  return {
    onPointerDown: event => {
      moved.current = false;
      if (event.button !== 0 || event.pointerType === 'touch' || event.target.closest('.chat-actions')) return;
      stop.current = follow(event.currentTarget, { x: event.clientX, y: event.clientY }, onMove, () => { moved.current = true; getSelection().removeAllRanges(); });
    },
    onClickCapture: event => { if (moved.current && event.detail) event.stopPropagation(); },
  };
}
