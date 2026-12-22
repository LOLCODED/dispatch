import { motion, useDragControls, useMotionValue, useTransform } from 'motion/react';
import { X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';

const interactive = 'a, button, iframe, .desk-screen, .widget-resize';
const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 };
const moves = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

function ResizeHandle({ onResize, onDone }) {
  const move = event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onResize({ x: event.clientX, y: event.clientY }); };
  return <span className="widget-resize" aria-hidden="true" onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={move} onLostPointerCapture={onDone}/>;
}

export function Widget({ ref, item, note, layoutKey, lifted, arrange, onRemove, children }) {
  const controls = useDragControls(), x = useMotionValue(0), y = useMotionValue(0);
  const zIndex = useTransform([x, y], ([left, top]) => left || top ? 5 : 0);
  const grab = event => {
    if (event.button !== 0 || event.target.closest(interactive) || event.pointerType !== 'mouse' && !event.target.closest('header')) return;
    controls.start(event);
  };
  const key = event => {
    if (event.target !== event.currentTarget) return;
    if (['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); onRemove(); }
    if (!moves[event.key]) return;
    event.preventDefault();
    if (event.shiftKey) arrange.grow(item.id, ['ArrowUp', 'ArrowDown'].includes(event.key) ? 'h' : 'w', moves[event.key]);
    else arrange.step(item.id, moves[event.key]);
  };
  return <motion.section ref={ref} className="widget" aria-label={item.title} aria-describedby="widget-keys" tabIndex={0} data-w={item.w} data-h={item.h} data-lifted={lifted || undefined}
    style={{ x, y, zIndex }} layout="position" layoutDependency={layoutKey} transition={spring} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}
    drag dragListener={false} dragControls={controls} dragSnapToOrigin dragMomentum={false} dragTransition={{ bounceStiffness: 420, bounceDamping: 30 }} whileDrag={{ scale: 1.04 }}
    onPointerDown={grab} onKeyDown={key} onDragStart={() => arrange.lift(item.id)} onDrag={(event, { point }) => arrange.over(item.id, point)} onDragEnd={arrange.drop}>
    <div className="widget-card">
      <header><h2>{item.title}</h2>{note !== undefined && note !== 0 && <small>{note}</small>}<IconButton type="button" size="icon-xs" className="widget-remove" label="Remove" icon={X} onClick={onRemove}/></header>
      <div className="widget-body">{children}</div>
      <ResizeHandle onResize={point => arrange.resize(item.id, point)} onDone={arrange.drop}/>
    </div>
  </motion.section>;
}
