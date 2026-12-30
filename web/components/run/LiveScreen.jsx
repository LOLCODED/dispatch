import { useEffect, useRef } from 'react';
import { api, apiStream } from '@/lib/workspace';
import { frameReader, keyEvent, pagePoint } from '@/lib/live-frames.mjs';

const buttons = ['left', 'middle', 'right'], sendEveryMs = 40;

function useFrames(base, canvas, onLive) {
  useEffect(() => {
    const stop = new AbortController();
    let next = null, drawing = false;
    const draw = async () => {
      drawing = true;
      while (next) {
        const jpeg = next; next = null;
        const picture = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })).catch(() => null), target = canvas.current;
        if (!picture || !target) continue;
        if (target.width !== picture.width || target.height !== picture.height) Object.assign(target, { width: picture.width, height: picture.height });
        target.getContext('2d').drawImage(picture, 0, 0); picture.close(); onLive(true);
      }
      drawing = false;
    };
    const read = frameReader(jpeg => { next = jpeg; if (!drawing) void draw(); });
    apiStream(`${base}/watch`, {}, stop.signal, read).then(() => null, error => error).then(error => { if (!stop.signal.aborted) onLive(false, error); });
    return () => stop.abort();
  }, [base, canvas, onLive]);
}

function useHands(base, held) {
  const waiting = useRef([]), timer = useRef(null), sending = useRef(Promise.resolve());
  useEffect(() => () => clearTimeout(timer.current), []);
  const flush = () => {
    timer.current = null;
    const events = waiting.current.splice(0, 60);
    if (events.length) sending.current = sending.current.then(() => api(`${base}/control`, { events })).catch(() => {});
  };
  return event => {
    if (!held || !event) return;
    if (event.type === 'move' && waiting.current.at(-1)?.type === 'move') waiting.current.pop();
    waiting.current.push(event);
    timer.current ??= setTimeout(flush, sendEveryMs);
  };
}

// The agent's browser as live video. While it is held, the pointer and the keyboard go to the page.
export function LiveScreen({ base, held, onLive, label = 'Live picture of the browser', children }) {
  const canvas = useRef(null), keys = useRef(null), frame = useRef(null), hand = useHands(base, held);
  useFrames(base, canvas, onLive);
  useEffect(() => { if (held) keys.current?.focus({ preventScroll: true }); }, [held]);
  const wheel = useRef(null);
  wheel.current = event => { event.preventDefault(); hand({ type: 'wheel', ...at(event), dx: event.deltaX, dy: event.deltaY }); };
  useEffect(() => {
    const target = frame.current, scroll = event => wheel.current(event);
    if (held) target.addEventListener('wheel', scroll, { passive: false });
    return () => target.removeEventListener('wheel', scroll);
  }, [held]);
  const at = event => pagePoint(event, canvas.current.getBoundingClientRect(), canvas.current);
  const press = type => event => { if (!held) return; event.preventDefault(); if (type === 'down') { canvas.current.setPointerCapture(event.pointerId); keys.current.focus({ preventScroll: true }); } hand({ type, ...at(event), button: buttons[event.button] ?? 'left' }); };
  const typed = event => { const { value } = event.target; if (event.nativeEvent.isComposing || !value) return; hand({ type: 'text', text: value.slice(0, 4000) }); event.target.value = ''; };
  return <div ref={frame} className="live-video" data-held={held || undefined}>
    <canvas ref={canvas} width={1280} height={800} role="img" aria-label={label} onPointerMove={event => hand({ type: 'move', ...at(event) })} onPointerDown={press('down')} onPointerUp={press('up')} onContextMenu={event => { if (held) event.preventDefault(); }}/>
    {held && <textarea ref={keys} className="live-keys" aria-label="Type into the page" autoCapitalize="off" autoComplete="off" spellCheck={false} onInput={typed} onCompositionEnd={typed} onKeyDown={event => { const key = keyEvent(event); if (key) { event.preventDefault(); hand(key); } }}/>}
    {children}
  </div>;
}
