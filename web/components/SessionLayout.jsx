import { Children, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/lib/tiles';
import { Columns2, LayoutPanelLeft, Rows2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';

export function LayoutMenu({ panes, tabs, current, vertical, narrow, save, move, browse }) {
  const index = tabs.indexOf(current);
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label="Session layout" title="Session layout · Drag a tab to an edge to split"><LayoutPanelLeft size={17}/></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {panes.length === 1 ? <DropdownMenuItem onSelect={browse}><Columns2 size={15}/>Choose session to split…</DropdownMenuItem> : <>
        {!narrow && <DropdownMenuItem onSelect={() => save({ vertical: !vertical })}>{vertical ? <Columns2 size={15}/> : <Rows2 size={15}/>}{vertical ? 'Side by side' : 'Stack'}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => save({ panes: panes.slice().reverse(), focus: 1 - panes.indexOf(current) })}>Swap panes</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => save({ panes: [current], focus: 0 })}>Single pane</DropdownMenuItem>
      </>}
      {index > 0 && <DropdownMenuItem onSelect={() => move(current, index - 1)}>Move tab left</DropdownMenuItem>}
      {index < tabs.length - 1 && <DropdownMenuItem onSelect={() => move(current, index + 1)}>Move tab right</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Divider({ ratio, save, stacked }) {
  const start = useRef(null);
  const clamp = value => Math.max(25, Math.min(75, Math.round(value)));
  function resize(event) {
    if (!start.current) return;
    const { origin, size, initial } = start.current;
    const delta = (stacked ? event.clientY : event.clientX) - origin;
    const next = clamp(initial + delta * 100 / size);
    event.currentTarget.parentElement.style.setProperty('--pane-ratio', next);
    return next;
  }
  return <div className="session-divider" role="separator" tabIndex={0} aria-label="Pane size"
    aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-valuemin={25} aria-valuemax={75} aria-valuenow={ratio}
    title="Drag to resize · Double-click to balance"
    onPointerDown={event => {
      if (event.button !== 0) return;
      const el = event.currentTarget;
      el.setPointerCapture(event.pointerId);
      start.current = { initial: ratio, origin: stacked ? event.clientY : event.clientX,
        size: stacked ? el.parentElement.clientHeight - el.clientHeight : el.parentElement.clientWidth - el.clientWidth };
    }}
    onPointerMove={resize}
    onPointerUp={event => {
      if (start.current) save({ ratio: resize(event) });
      start.current = null;
    }}
    onLostPointerCapture={event => {
      if (start.current) event.currentTarget.parentElement.style.setProperty('--pane-ratio', ratio);
      start.current = null;
    }}
    onDoubleClick={() => save({ ratio: 50 })}
    onKeyDown={event => {
      const keys = stacked ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (!keys.includes(event.key) && event.key !== 'Enter') return;
      event.preventDefault();
      save({ ratio: event.key === 'Enter' ? 50 : clamp(ratio + (event.key === keys[0] ? -5 : 5)) });
    }}/>;
}

// Preview and commit the same two-pane layout. Dropping a third tab replaces only the targeted viewer.
function destination(event, rect, id, panes, tabs, ratio, stacked, narrow) {
  const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  const split = panes.length === 2, visible = panes.includes(id);
  const target = split && (stacked ? y : x) >= ratio / 100 ? 1 : 0;
  const vertical = narrow || Math.min(y, 1-y) < Math.min(x, 1-x);
  const position = vertical ? y : x;
  if ((!split || (visible && vertical !== stacked)) && Math.min(position, 1-position) < .25) {
    const other = panes.find(p => p !== id) ?? tabs.findLast(t => t !== id);
    if (!other) return null;
    const first = position < .5;
    const area = vertical ? first ? 'top' : 'bottom' : first ? 'left' : 'right';
    return { area, label: 'Split ' + area, change: { panes: first ? [id, other] : [other, id], vertical, ratio: 50, focus: first ? 0 : 1 } };
  }
  if (panes[target] === id) return null;
  const next = visible ? panes.slice().reverse() : panes.map((pane, i) => i === target ? id : pane);
  return { area: split ? target ? 'second' : 'first' : 'whole', label: visible ? 'Swap panes' : 'Open here',
    change: { panes: next, focus: target } };
}

export function useSessionLayout({ panes, tabs, ratio = 50, vertical, place, move }) {
  const narrow = useMediaQuery('(max-width:760px)');
  const stacked = vertical || narrow;
  const surface = useRef(null), start = useRef(null), moved = useRef(false);
  const [preview, show] = useState(null);
  function at(event, id) {
    if (!surface.current) return null;
    const rect = surface.current.getBoundingClientRect();
    if (event.clientY < rect.top) {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      if (start.current?.grip && panes.length === 2 && target?.closest('.desk-tabs')) {
        return { area: 'whole', label: 'Return to tabs', change: { panes: panes.filter(p => p !== id), focus: 0 } };
      }
      const tab = target?.closest('[data-session-tab]');
      const index = tabs.indexOf(tab?.dataset.sessionTab);
      if (index >= 0 && tabs.includes(id) && tabs[index] !== id) return { index, side: index > tabs.indexOf(id) ? 'after' : 'before' };
      return null;
    }
    return destination(event, rect, id, panes, tabs, ratio, stacked, narrow);
  }
  function cancel() {
    start.current = null;
    show(null);
  }
  function dragProps(id, grip = false) {
    return {
      onPointerDown(event) {
        if (!event.isPrimary) return;
        moved.current = false;
        if (event.button !== 0 || event.pointerType === 'touch') return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { grip, x: event.clientX, y: event.clientY, pointer: event.pointerId };
      },
      onPointerMove(event) {
        const origin = start.current;
        if (origin?.pointer !== event.pointerId) return;
        if (!moved.current && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5) return;
        moved.current = true;
        const next = at(event, id);
        if (next?.area !== preview?.area || next?.index !== preview?.index) show(next);
      },
      onPointerUp(event) {
        if (start.current?.pointer !== event.pointerId) return;
        const next = moved.current && at(event, id);
        cancel();
        if (next?.change) place(id, next.change);
        if (next?.index != null) move(id, next.index);
      },
      onLostPointerCapture: cancel,
      onClickCapture(event) {
        if (moved.current && event.detail) event.stopPropagation();
      },
    };
  }
  useEffect(() => {
    function escape(event) {
      if (start.current && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, []);
  return { surface, preview, stacked, narrow, dragProps };
}

export function SessionPanes({ children, ratio = 50, stacked, surface, preview, save }) {
  const views = Children.toArray(children);
  if (views.length === 2) views.splice(1, 0, <Divider key="divider" ratio={ratio} stacked={stacked} save={save}/>);
  return <div ref={surface} className={'session-panes' + (stacked ? ' stacked' : '')} style={{ '--pane-ratio': ratio }}>
    {views}
    {preview?.area && <div className="session-drops">
      <div data-area={preview.area}><span>{preview.label}</span></div>
    </div>}
  </div>;
}
