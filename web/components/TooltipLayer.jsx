import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tooltipFor, tooltipTarget } from '@/lib/tooltip.mjs';

const delayMs = 200, gap = 7, margin = 8;

function place(box, { width, height }) {
  const below = box.bottom + gap + height <= innerHeight - margin;
  return { left: Math.max(margin, Math.min(innerWidth - width - margin, box.left + box.width / 2 - width / 2)), top: below ? box.bottom + gap : box.top - gap - height };
}

// The browser would show its own, slower copy of a title, so it is set aside while this one is up.
function holdTitle(element) {
  const title = element.getAttribute('title');
  if (title === null) return () => {};
  element.removeAttribute('title');
  return () => { if (!element.hasAttribute('title')) element.setAttribute('title', title); };
}

// Gives every control that shows only an icon its name on hover and keyboard focus, wherever it was made.
export function TooltipLayer() {
  const [shown, show] = useState(null), bubble = useRef(null);
  useEffect(() => {
    let current = null, timer = 0, release = () => {};
    const leave = () => { clearTimeout(timer); release(); release = () => {}; current = null; show(null); };
    const enter = (event, after) => {
      const element = tooltipTarget(event.target);
      if (element === current) return;
      leave();
      const label = element && tooltipFor(element);
      if (!label) return;
      current = element; release = holdTitle(element);
      timer = setTimeout(() => { if (element.isConnected) show({ label, box: element.getBoundingClientRect() }); }, after);
    };
    const hover = event => { if (event.pointerType !== 'touch' && !event.buttons) enter(event, delayMs); }, focus = event => { if (event.target.matches?.(':focus-visible')) enter(event, 0); };
    const events = [['pointerover', hover], ['focusin', focus], ['focusout', leave], ['pointerdown', leave], ['keydown', leave], ['scroll', leave]];
    for (const [name, listener] of events) document.addEventListener(name, listener, true);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => { leave(); for (const [name, listener] of events) document.removeEventListener(name, listener, true); document.documentElement.removeEventListener('pointerleave', leave); };
  }, []);
  useLayoutEffect(() => {
    if (!shown) return;
    if (!bubble.current.matches(':popover-open')) bubble.current.showPopover();
    const { left, top } = place(shown.box, bubble.current.getBoundingClientRect());
    Object.assign(bubble.current.style, { left: `${left}px`, top: `${top}px` });
  }, [shown]);
  return shown && createPortal(<div ref={bubble} popover="manual" role="tooltip" className="action-tooltip tooltip-layer">{shown.label}</div>, document.body);
}
