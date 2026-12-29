import { followEvents } from '@/lib/event-stream';
import { Problem } from '@/components/ui/notice';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { isMac } from '@/lib/shell.mjs';
import { fromBase64, selectedText } from '@/lib/terminal-copy.mjs';
import { scrollTo, terminalInput } from '@/lib/terminal-keys.mjs';
import { cellAt, lineHeight, useTerminalMouse } from '@/lib/use-terminal-mouse';
import { terminalPath } from '@/lib/terminals';
import { api } from '@/lib/workspace';

const plainShells = new Set(['shell', 'command']);
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
// A split can exceed the browser's per-host connection limit. Route frames
// directly to the interested screen so output never re-renders its siblings.
const Stream = createContext(null);
export function TerminalStream({ ids, children }) {
  const stream = useRef({ listeners: new Map(), frames: new Map() }).current;
  const key = [...ids].sort().join(',');
  useEffect(() => {
    if (!key) return;
    const each = action => () => stream.listeners.forEach(listener => listener[action]());
    const stop = followEvents('/api/terminals/stream?ids=' + key, { onLost: each('lost'), onBack: each('back'), onMessage: event => {
      const { id, frame, exit } = JSON.parse(event.data);
      if (exit) refresh();
      else {
        stream.frames.set(id, frame);
        stream.listeners.get(id)?.update(frame);
      }
    } });
    return () => { stop(); stream.frames.clear(); };
  }, [key]);
  return <Stream.Provider value={stream}>{children}</Stream.Provider>;
}

// A trackpad reports many small moves. They add up to whole lines, and what arrives during a request goes out with the next one.
function useWheel(el, post) {
  const wheel = useRef({ pixels: 0, busy: false }).current;
  async function flush() {
    const lines = Math.trunc(wheel.pixels / lineHeight);
    if (wheel.busy || !lines) return;
    wheel.busy = true; wheel.pixels -= lines * lineHeight;
    await post({ wheel: lines, row: wheel.row, col: wheel.col });
    wheel.busy = false;
    flush();
  }
  return event => {
    const unit = event.deltaMode === 1 ? lineHeight : event.deltaMode === 2 ? el.current.clientHeight : 1;
    wheel.pixels += event.deltaY * unit;
    Object.assign(wheel, cellAt(el.current, event));
    flush();
  };
}

// A program can copy for its user, also from another device. Only the screen in use takes it, and never something from before it was opened.
function useCopied(el, fail) {
  const seen = useRef(null);
  return ({ copy }) => {
    const old = seen.current === null || !copy || copy.id === seen.current;
    seen.current = copy?.id ?? seen.current ?? 0;
    if (old || !document.hasFocus() || !el.current?.contains(document.activeElement)) return;
    navigator.clipboard.writeText(fromBase64(copy.data)).catch(() => fail('Could not copy that. Hold Shift to select it, then copy.'));
  };
}

export function Screen({ session, onFrame, onExit, easyPaste = false }) {
  const [frame, setFrame] = useState(null),
    [problem, setProblem] = useState(''),
    [away, setAway] = useState(false);
  const el = useRef(),
    queue = useRef(Promise.resolve());
  const stream = useContext(Stream);
  const path = terminalPath(session);
  const copied = useCopied(el, setProblem);
  useEffect(() => { if (frame) onFrame?.(frame); }, [frame]);
  function send(data) {
    return queue.current = queue.current.then(() => api(path, data)).catch((error) => setProblem(error.message));
  }
  useEffect(() => {
    const update = value => { setFrame(value); setProblem(''); copied(value); };
    const lost = () => setAway(true), back = () => setAway(false);
    let stop;
    if (stream) {
      stream.listeners.set(session.id, { update, lost, back });
      if (stream.frames.has(session.id)) update(stream.frames.get(session.id));
    }
    else {
      stop = followEvents(path, { onMessage: event => update(JSON.parse(event.data)), onLost: lost, onBack: back, onExit: ended => { onExit?.(ended); refresh(); } });
    }
    if (el.current.closest('[data-focused=true]') && !document.activeElement?.matches('input, textarea, [contenteditable]'))
      el.current.focus({ preventScroll: true });
    // Animated tile transitions can pass through a one-column screen.
    // Resizing a PTY to that width permanently truncates existing rows.
    let timer;
    const resize = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      clearTimeout(timer);
      if (session.status !== 'running' || width <= 0 || height <= 0) return;
      const cell = el.current.querySelector('i').getBoundingClientRect().width;
      const cols = Math.floor(width / cell), rows = Math.floor(height / 19);
      if (!cell || cols < 12 || rows < 2) return;
      timer = setTimeout(() => { queue.current = queue.current.then(() => api(path, { rows, cols })).catch(() => {}); }, 80);
    });
    resize.observe(el.current);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      stop?.();
      stream?.listeners.delete(session.id);
    };
  }, [path, session.status, stream]);
  const onWheel = useWheel(el, send);
  const mouse = useTerminalMouse(el, send, session.status === 'running' ? frame?.mouse : null);
  function appKey(e) {
    const selected = e.key.toLowerCase() === 'c' && selectedText(el.current);
    if (!selected) return;
    e.preventDefault();
    navigator.clipboard.writeText(selected).catch(() => setProblem('Could not copy the selection.'));
  }
  function key(e) {
    if (e.ctrlKey && e.shiftKey && !e.altKey && /^[a-z]$/i.test(e.key)) return appKey(e);
    if (easyPaste && e.ctrlKey && e.key === 'v') return;
    if (e.nativeEvent.isComposing || session.status !== 'running') return;
    const scroll = scrollTo(e, frame ?? {}), input = scroll === null ? terminalInput(e, { application: frame?.application, mac: isMac(), newline: !plainShells.has(session.profile) }) : null;
    if (scroll === null && input === null) return;
    e.preventDefault();
    send(scroll === null ? { input } : { scroll });
  }
  function copy(e) {
    const text = selectedText(el.current);
    if (!text) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
  }
  function paste(e) {
    e.preventDefault();
    if (session.status !== 'running') return;
    const text = e.clipboardData.getData('text/plain');
    if (text.length > 16000) {
      setProblem('Paste up to 16,000 characters at a time.');
      return;
    }
    send({ input: frame?.paste ? '\x1b[200~' + text + '\x1b[201~' : text });
  }
  return (
    <>
      <div
        className="desk-screen"
        ref={el}
        tabIndex={0}
        role="application"
        aria-label={session.profile + ' terminal'}
        onPaste={paste}
        onCopy={copy}
        {...mouse}
        onKeyDown={key}
        onWheel={(e) => session.status === 'running' && onWheel(e)}
      >
        <i>M</i>
        {frame?.spans.map(([row, col, text, fg, bg, bold, underline, dim, inverse, italic]) => (
          <span
            key={row + '-' + col}
            data-row={row}
            data-col={col}
            style={{
              position: 'absolute',
              top: row * 19,
              left: col + 'ch',
              color: inverse ? bg || '#141715' : fg,
              background: inverse ? fg || '#e2ebde' : bg,
              fontWeight: bold ? 700 : 400,
              textDecoration: underline ? 'underline' : 'none',
              opacity: dim ? 0.6 : 1,
              fontStyle: italic ? 'italic' : 'normal',
            }}
          >
            {text}
          </span>
        ))}
        {frame && !frame.hidden && <b style={{ left: frame.cursor[1] + 'ch', top: frame.cursor[0] * 19 }} />}
      </div>
      {away && <p className="muted" role="status">Reconnecting…</p>}
      <Problem>{problem}</Problem>
      {session.result && <p>{session.result}</p>}
    </>
  );
}
