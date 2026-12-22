import { useRef, useState } from 'react';
import { saveHome } from '@/lib/widgets';
import { moveWidget, nearestSpan, widgetSpans } from '../../../src/widget-layout.mjs';

const columns = 6, settleDistance = 48;
const within = (element, { x, y }) => x >= element.offsetLeft && x <= element.offsetLeft + element.offsetWidth && y >= element.offsetTop && y <= element.offsetTop + element.offsetHeight;
const layoutOf = items => items.map(({ id, w, h }) => ({ id, w, h }));

function neighbour(kind, value, step) {
  const spans = widgetSpans[kind];
  return spans[Math.min(spans.length - 1, Math.max(0, spans.indexOf(value) + step))];
}

// The order changes live while a widget is held and is saved once it is dropped.
export function useArrange(items) {
  const grid = useRef(null), elements = useRef(new Map()), last = useRef(null), held = useRef(null);
  const [draft, setDraft] = useState(null), [lifted, setLifted] = useState(null), [said, say] = useState('');
  const order = draft ?? layoutOf(items), byId = new Map(items.map(item => [item.id, item]));
  const update = next => { held.current = next; setDraft(next); };
  const local = point => { const box = grid.current.getBoundingClientRect(); return { x: point.x - box.left, y: point.y - box.top }; };
  const size = (id, change) => order.map(item => item.id === id ? { ...item, ...change } : item);

  const over = (id, point) => {
    const spot = local(point), target = order.find(item => item.id !== id && elements.current.has(item.id) && within(elements.current.get(item.id), spot));
    if (!target) return;
    const { current } = last, again = current?.target === target.id && Math.hypot(spot.x - current.x, spot.y - current.y) < settleDistance;
    if (again) return;
    last.current = { target: target.id, ...spot };
    update(moveWidget(order, id, target.id));
  };
  const resize = (id, point) => {
    const element = elements.current.get(id), spot = local(point), { columnGap, gridAutoRows } = getComputedStyle(grid.current), gap = parseFloat(columnGap);
    const w = nearestSpan('w', (spot.x - element.offsetLeft + gap) / ((grid.current.clientWidth + gap) / columns)), h = nearestSpan('h', (spot.y - element.offsetTop + gap) / (parseFloat(gridAutoRows) + gap));
    const current = order.find(item => item.id === id);
    if (current.w !== w || current.h !== h) update(size(id, { w, h }));
  };
  const drop = () => {
    if (held.current) saveHome(held.current);
    held.current = null; last.current = null;
    setDraft(null); setLifted(null);
  };
  const step = (id, by) => {
    const index = order.findIndex(item => item.id === id), target = order[index + by];
    if (!target) return;
    saveHome(moveWidget(order, id, target.id));
    say(`${byId.get(id).title}, position ${index + by + 1} of ${order.length}`);
  };
  const grow = (id, kind, by) => saveHome(size(id, { [kind]: neighbour(kind, order.find(item => item.id === id)[kind], by) }));
  const register = id => element => { if (element) elements.current.set(id, element); else elements.current.delete(id); };
  return { grid, register, lifted, said, arrange: { lift: setLifted, over, resize, drop, step, grow }, shown: order.flatMap(item => byId.has(item.id) ? [{ ...byId.get(item.id), ...item }] : []) };
}
