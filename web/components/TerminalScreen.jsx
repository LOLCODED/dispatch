import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/workspace';

const keys = {
  Enter: '\r',
  Escape: '\x1b',
  Backspace: '\x7f',
  Tab: '\t',
  Delete: '\x1b[3~',
  PageUp: '\x1b[5~',
  PageDown: '\x1b[6~',
  Home: '\x1b[H',
  End: '\x1b[F',
};
const arrows = { ArrowUp: 'A', ArrowDown: 'B', ArrowLeft: 'D', ArrowRight: 'C' };
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
export function Screen({ session }) {
  const [frame, setFrame] = useState(null),
    [problem, setProblem] = useState('');
  const el = useRef(),
    queue = useRef(Promise.resolve());
  const path = '/api/terminals/' + session.id;
  function send(data) {
    queue.current = queue.current.then(() => api(path, data)).catch((error) => setProblem(error.message));
  }
  useEffect(() => {
    const source = new EventSource(path);
    source.onmessage = (event) => {
      setFrame(JSON.parse(event.data));
      setProblem('');
    };
    source.onerror = () => setProblem('Reconnecting…');
    source.addEventListener('exit', () => {
      source.close();
      refresh();
    });
    if (el.current.closest('[data-focused=true]')) el.current.focus();
    const resize = new ResizeObserver(
      ([
        {
          contentRect: { width, height },
        },
      ]) => {
        if (session.status === 'running' && width > 0)
          send({
            rows: Math.floor(height / 19),
            cols: Math.floor(width / el.current.querySelector('i').getBoundingClientRect().width),
          });
      },
    );
    resize.observe(el.current);
    return () => {
      resize.disconnect();
      source.close();
    };
  }, [path, session.status]);
  function key(e) {
    if ((e.ctrlKey && [']', '[', 'k', 'K'].includes(e.key)) || e.metaKey || e.isComposing || session.status !== 'running') return;
    let input = Object.hasOwn(keys, e.key) ? keys[e.key] : null;
    if (Object.hasOwn(arrows, e.key)) input = '\x1b' + (frame?.application ? 'O' : '[') + arrows[e.key];
    if (e.key.length === 1) input = e.ctrlKey ? String.fromCharCode(e.key.toUpperCase().charCodeAt(0) & 31) : e.key;
    if (input) {
      e.preventDefault();
      send({ input });
    }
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
        onKeyDown={key}
        onWheel={(e) => session.status === 'running' && send({ scroll: Math.max(0, (frame?.scroll || 0) - Math.sign(e.deltaY) * 4) })}
      >
        <i>M</i>
        {frame?.spans.map(([row, col, text, fg, bg, bold, underline, dim, inverse, italic]) => (
          <span
            key={row + '-' + col}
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
      {problem && <p role="alert">{problem}</p>}
      {session.result && <p>{session.result}</p>}
    </>
  );
}
