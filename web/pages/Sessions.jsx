import { Select } from '@/components/Select';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Plus, SquareTerminal, X } from 'lucide-react';
import { api, Link, useWorkspace } from '@/lib/workspace';

const modes = { standard: 'CLI defaults', full: 'Full access', workspace: 'Workspace', 'read-only': 'Read only' };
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
function Screen({ session }) {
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
    el.current.focus();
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
  }, [path]);
  function key(e) {
    if (e.metaKey || e.isComposing || session.status !== 'running') return;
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
        onWheel={(e) => send({ scroll: Math.max(0, (frame?.scroll || 0) - Math.sign(e.deltaY) * 4) })}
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
export function Sessions({ embedded = false }) {
  const { state } = useWorkspace(),
    sessions = state.sessions ?? [];
  const [profile, setProfile] = useState('codex'),
    [access, setAccess] = useState(state.projects.length ? 'full' : 'standard'),
    [projectId, setProject] = useState(state.projects[0]?.id ?? '');
  const [id, select] = useState(() => new URLSearchParams(location.search).get('id')),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const current = sessions.find((s) => s.id === id) ?? sessions.at(-1);
  useEffect(() => {
    function shortcut(event) {
      if (!event.ctrlKey || event.key !== ']' || !sessions.length) return;
      event.preventDefault();
      select(sessions[(sessions.indexOf(current) + 1) % sessions.length].id);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [sessions, current]);
  const [ending, end] = useState(null);
  async function act(close) {
    if (close && current.status === 'running' && ending !== current.id) {
      end(current.id);
      return;
    }
    end(null);
    setBusy(true);
    fail('');
    try {
      if (close) await api('/api/terminals/' + current.id, { close: true });
      else {
        const target = projectId.startsWith('run:') ? { runId: projectId.slice(4) } : { projectId };
        const item = await api('/api/terminals', { profile, access, ...target });
        select(item.id);
      }
      refresh();
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={'desk desk-sessions' + (embedded ? ' embedded' : '')}>
      <div className="desk-tools">
        <Select
          aria-label="Working folder"
          value={projectId}
          onChange={(e) => {
            setProject(e.target.value);
            if (['codex', 'claude'].includes(profile)) setAccess(e.target.value ? 'full' : 'standard');
          }}
        >
          <option value="">Home folder</option>
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {state.runs
            .filter((r) => !r.supersededBy && !r.worktreeRemovedAt && ['ready', 'blocked', 'failed'].includes(r.status))
            .slice(0, 20)
            .map((r) => (
              <option key={r.id} value={'run:' + r.id}>
                Worktree · {r.title}
              </option>
            ))}
        </Select>
        <Select
          aria-label="Terminal profile"
          value={profile}
          onChange={(e) => {
            setProfile(e.target.value);
            setAccess(projectId && ['codex', 'claude'].includes(e.target.value) ? 'full' : 'standard');
          }}
        >
          {['codex', 'claude', 'grok', 'cursor', 'opencode', 'pi', 'shell'].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </Select>
        <Select aria-label="Terminal access" value={access} onChange={(e) => setAccess(e.target.value)}>
          {(profile === 'codex' ? Object.keys(modes) : profile === 'claude' ? ['standard', 'full'] : ['standard']).map((k) => (
            <option key={k} value={k}>
              {modes[k]}
            </option>
          ))}
        </Select>
        <button className="desk-primary" disabled={busy} onClick={() => act(false)}>
          <Plus size={15} />
          New session
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="desk-tabs">
        {sessions.map((s) => (
          <button
            key={s.id}
            aria-pressed={s === current}
            onClick={() => {
              end(null);
              select(s.id);
            }}
          >
            {s.profile} · {s.name} {s.status === 'exited' ? '(ended)' : ''}
          </button>
        ))}
      </div>
      {current ? (
        <>
          <div className="desk-tools">
            <small>
              {current.profile} · {modes[current.access]} · {current.status}
            </small>
            <a href={'/sessions?id=' + current.id} target="_blank" rel="noreferrer">
              Pop out <ArrowUpRight size={14} />
            </a>
            {ending === current.id && <button onClick={() => end(null)}>Keep running</button>}
            <button disabled={busy} onClick={() => act(true)}>
              <X size={14} />
              {ending === current.id ? 'Confirm end session' : 'End session'}
            </button>
          </div>
          <Screen key={current.id} session={current} />
        </>
      ) : (
        <div className="desk-empty">
          <SquareTerminal size={28} />
          <strong>Open a native CLI</strong>Sessions keep running when you leave this window.
          <Link href="/director">Back to Home</Link>
        </div>
      )}
    </section>
  );
}
