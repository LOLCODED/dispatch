import { useRef } from 'react';

export const lineHeight = 19;
export function cellAt(root, { clientX, clientY }) {
  const { left, top } = root.getBoundingClientRect(), width = root.querySelector('i').getBoundingClientRect().width || 1;
  return { row: Math.max(0, Math.floor((clientY - top) / lineHeight)), col: Math.max(0, Math.floor((clientX - left) / width)) };
}

const buttons = [0, 1], sameCell = (one, other) => one?.row === other.row && one?.col === other.col;

// A program that follows the mouse gets clicks and drags. With Shift held, or in any other program, the mouse selects text.
export function useTerminalMouse(el, send, mode) {
  const mouse = useRef({ held: null, at: null, next: null, busy: false }).current, follows = Boolean(mode) && mode !== 'none';
  const place = event => ({ ...cellAt(el.current, event), shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey });
  // Only the newest place matters while the last one is still on its way.
  async function flush() {
    if (mouse.busy || !mouse.next) return;
    const data = mouse.next;
    mouse.busy = true; mouse.next = null;
    await send(data);
    mouse.busy = false;
    flush();
  }
  const onPointerDown = event => {
    if (!follows || event.shiftKey || !buttons.includes(event.button)) return;
    event.preventDefault();
    el.current.focus({ preventScroll: true });
    getSelection().removeAllRanges();
    el.current.setPointerCapture(event.pointerId);
    Object.assign(mouse, { held: event.button, at: place(event) });
    send({ mouse: 'down', button: event.button, ...mouse.at });
  };
  const onPointerMove = event => {
    if (!follows || !(mode === 'move' || mode === 'drag' && mouse.held !== null)) return;
    const at = place(event);
    if (sameCell(mouse.at, at) || mouse.held === null && event.shiftKey) return;
    Object.assign(mouse, { at, next: { mouse: 'move', ...(mouse.held !== null && { button: mouse.held }), ...at } });
    flush();
  };
  const onPointerUp = event => {
    if (mouse.held === null) return;
    const button = mouse.held;
    Object.assign(mouse, { held: null, next: null });
    send({ mouse: 'up', button, ...place(event) });
  };
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}
