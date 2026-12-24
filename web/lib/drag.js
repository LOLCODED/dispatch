import './drag.css';
import { useLayoutEffect, useRef } from 'react';
import { spring as springCurve } from 'motion';
import { prefersReducedMotion } from './motion';
import { roomFor, slotAt } from './drag-room.mjs';

export const liftScale = 1.04;
export const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 };

const [, milliseconds, easing] = String(springCurve({ keyframes: [0, 1], ...spring })).match(/^([\d.]+)ms (.+)$/), timing = { duration: Number(milliseconds), easing };
document.documentElement.style.setProperty('--glide', `${milliseconds}ms ${easing}`);

const offset = ({ x, y }) => `${x}px ${y}px`;
const still = offset({ x: 0, y: 0 });

export function glide(element, from) {
  if (prefersReducedMotion() || Math.hypot(from.x, from.y) < 1) return;
  element.animate([{ translate: offset(from) }, { translate: still }], timing);
}

// Call the returned function right before the change that moves things: whatever ends up elsewhere glides there.
export function useGlide(surface, attribute) {
  const before = useRef(null);
  const places = () => new Map([...surface.current?.querySelectorAll(`[${attribute}]`) ?? []].map(element => [element.getAttribute(attribute), { element, box: element.getBoundingClientRect() }]));
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (old) for (const [id, { element, box }] of places()) if (old.has(id)) glide(element, { x: old.get(id).box.x - box.x, y: old.get(id).box.y - box.y });
  });
  return () => { before.current = places(); };
}

// A copy in the top layer follows the pointer, so a scrolling strip or list cannot clip it.
export function hold(element, place = element) {
  const home = element.getBoundingClientRect(), copy = element.cloneNode(true);
  copy.classList.add('drag-held');
  copy.removeAttribute('data-session-tab');
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.popover = 'manual';
  Object.assign(copy.style, { left: `${home.x}px`, top: `${home.y}px`, width: `${home.width}px`, height: `${home.height}px`, translate: still });
  element.parentElement.append(copy);
  copy.showPopover();
  place.dataset.heldPlace = 'true';
  const release = () => { copy.remove(); delete place.dataset.heldPlace; };
  return {
    move: by => { copy.style.translate = offset(by); },
    land: () => requestAnimationFrame(() => {
      if (prefersReducedMotion()) return release();
      const box = element.isConnected && element.getBoundingClientRect();
      const end = box ? { translate: offset({ x: box.x - home.x, y: box.y - home.y }), scale: 1 } : { opacity: 0 };
      copy.animate([{}, end], timing).finished.then(release, release);
    }),
  };
}

export function makeRoom(elements, axis, scroller) {
  const boxes = elements.map(element => element.getBoundingClientRect()), scroll = axis === 'x' ? 'scrollLeft' : 'scrollTop', start = scroller[scroll];
  const spans = boxes.map(box => axis === 'x' ? { start: box.left, end: box.right } : { start: box.top, end: box.bottom });
  for (const element of elements) element.dataset.makingRoom = 'true';
  return {
    at: point => slotAt(spans, point[axis] + scroller[scroll] - start),
    show: (from, to) => roomFor(spans, from, to).forEach((by, index) => { elements[index].style.translate = offset({ x: 0, y: 0, [axis]: by }); }),
    clear: () => { for (const element of elements) { delete element.dataset.makingRoom; element.style.removeProperty('translate'); } },
  };
}
