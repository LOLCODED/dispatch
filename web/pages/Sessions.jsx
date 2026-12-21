import { Select } from '@/components/Select';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Plus, SquareTerminal, X } from 'lucide-react';
import { api, Link, preference, savePreference, terminal, useWorkspace } from '@/lib/workspace';
import { ChatTile } from '@/components/run/ChatTile';
import { Lightbox } from '@/components/run/Artifacts';
import { appendReference } from '@/components/run/RunComposer';
import { useDraft, useRunHistory, useRunStream } from '@/lib/run-hooks';
import { blockedQuestion } from './Run';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';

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
    if ((e.ctrlKey && [']', '['].includes(e.key)) || e.metaKey || e.isComposing || session.status !== 'running') return;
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
function Conversation({ id }) {
  const { state } = useWorkspace();
  const { run, setRun, error } = useRunStream(id), { history } = useRunHistory(id);
  const [draft, setDraft] = useDraft('dispatch-followup-' + id);
  const [preview, show] = useState(null), composerRef = useRef(null), answerRef = useRef(null);
  if (!run) return <p>{error || 'Opening conversation…'}</p>;
  return <div className="session-chat">
    <ChatTile run={run} history={history} labels={state.labels} request={run.interactions?.find(i => i.status === 'pending')}
      question={blockedQuestion(run)} draft={draft} setDraft={setDraft} composerRef={composerRef}
      answerRef={answerRef} onUpdate={setRun} onOpenArtifact={show}/>
    <Lightbox preview={preview} onClose={() => show(null)} onNavigate={show}
      onReference={text => answerRef.current ? answerRef.current(text) : setDraft(value => appendReference(value, text))}/>
  </div>;
}

const sorts = [
  { value: 'recent', label: 'Recent first', compare: (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) },
  { value: 'agent', label: 'Provider', compare: (a, b) => a.profile.localeCompare(b.profile) },
  { value: 'name', label: 'Name', compare: (a, b) => a.name.localeCompare(b.name) },
];
function readLayout(key) {
  try {
    const saved = JSON.parse(preference(key));
    if (Array.isArray(saved?.tabs) && Array.isArray(saved.panes)) return saved;
  } catch { /* Fresh layout */ }
  return { tabs: [], panes: [], focus: 0, vertical: false };
}

function Launcher({ state, workspaceId, opened, fail }) {
  const [profile, pick] = useState('codex'), [access, permit] = useState('standard');
  const [folder, choose] = useState(state.projects[0]?.id ?? ''), [busy, starting] = useState(false);
  const worktrees = state.runs.filter(r => r.worktree && !r.supersededBy && !r.worktreeRemovedAt && terminal.has(r.status));
  const history = ['codex', 'claude'].includes(profile);
  async function launch(resume) {
    starting(true);
    fail('');
    try {
      const target = folder.startsWith('run:') ? { runId: folder.slice(4) } : { projectId: folder };
      const session = await api('/api/terminals', { ...target, workspaceId, profile, access, history: resume });
      opened(session.id);
      refresh();
    } catch (error) { fail(error.message); }
    finally { starting(false); }
  }
  return <div className="desk-tools">
    <Select aria-label="Working folder" value={folder} onChange={event => { choose(event.target.value); permit('standard'); }}>
      <option value="">Home folder</option>
      {state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      {worktrees.map(r => <option key={r.id} value={'run:' + r.id}>{'Worktree · ' + r.title}</option>)}
    </Select>
    <Select aria-label="Terminal profile" value={profile} onChange={event => { pick(event.target.value); permit('standard'); }}>
      {['codex','claude','grok','cursor','opencode','pi','shell'].map(p => <option key={p}>{p}</option>)}
    </Select>
    {history && <Select aria-label="Terminal access" value={access} onChange={event => permit(event.target.value)}>
      {(profile === 'codex' ? Object.keys(modes) : ['standard','full']).map(k => <option key={k} value={k}>{modes[k]}</option>)}
    </Select>}
    <button className="desk-primary" disabled={busy} onClick={() => launch(false)}><Plus size={15}/>New session</button>
    {history && access === 'standard' && <button disabled={busy} onClick={() => launch(true)}>CLI history</button>}
  </div>;
}

function SessionPane({ session, focused, focus, close, fail, visible }) {
  const [ending, confirm] = useState(false), [name, rename] = useState(null);
  async function control(data) {
    try {
      await api('/api/terminals/' + session.id, data);
      if (data.close) close();
      rename(null);
      refresh();
    } catch (error) { fail(error.message); }
  }
  return <section className="session-pane" data-focused={focused} onPointerDown={focus} onFocus={focus}>
    <header className="desk-tools">
      <small>{session.profile} · {session.activity} {session.access && '· ' + modes[session.access]}</small>
      {(session.chat || session.runId) && <Link href={'/runs/' + (session.runId ?? session.id)}>Open task & evidence</Link>}
      <a href={'/sessions?id=' + session.id} target="_blank" rel="noreferrer">Pop out <ArrowUpRight size={14}/></a>
      {session.chat ? <button onClick={close}>Close tab</button> : <>
        {name === null ? <button onClick={() => rename(session.name)}>Rename</button> :
          <form onSubmit={e => { e.preventDefault(); control({ name }); }}>
            <input aria-label="Session name" maxLength={80} value={name} onChange={e => rename(e.target.value)}/>
            <button disabled={!name.trim()}>Save</button><button type="button" onClick={() => rename(null)}>Cancel</button>
          </form>}
        {ending && <button onClick={() => confirm(false)}>Keep running</button>}
        <button onClick={() => ending || session.status === 'exited' ? control({ close: true }) : confirm(true)}>
          <X size={14}/>{ending ? 'Confirm end session' : session.status === 'exited' ? 'Close tab' : 'End session'}
        </button>
      </>}
    </header>
    {visible && (session.chat ? <Conversation id={session.id}/> : <Screen session={session}/>)}
  </section>;
}

function SessionDesk({ workspace, embedded, detached }) {
  const { scope, state } = workspace;
  const key = 'desk.tabs.' + (scope?.id || 'all');
  const [layout, update] = useState(() => detached ? { tabs: [detached], panes: [detached], focus: 0 } : readLayout(key));
  const [error, fail] = useState(''), [visible, display] = useState(true);
  const [browse, toggle] = useState(false), controls = useListControls(sorts);
  const search = useRef(null), container = useRef(null);
  const chats = state.runs.filter(r => !r.supersededBy).map(r => ({
    chat: true, createdAt: r.createdAt, id: r.id, profile: r.provider || 'Chat', name: r.title, project: r.project?.name,
    activity: r.pendingRequest || r.status === 'blocked' ? 'Waiting' : state.labels[r.status] || r.status,
    working: !terminal.has(r.status) || r.status === 'blocked',
  }));
  const items = [...state.sessions, ...chats];
  const byId = new Map(items.map(s => [s.id, s]));
  const tabs = [...new Set([...layout.tabs, ...state.sessions.map(s => s.id)])].filter(id => byId.has(id));
  const panes = layout.panes.filter(id => byId.has(id));
  if (!panes.length && !detached && tabs.length) panes.push(tabs.at(-1));
  const focus = panes[layout.focus] ? layout.focus : 0;
  const current = panes[focus];
  const matches = filterSort(items, { query: controls.query, compare: controls.compare,
    matches: (s, q) => textMatches([s.name, s.profile, s.activity, s.project], q) });
  const page = usePage(matches, 10, controls.query + controls.sort);
  function save(patch) {
    const next = { ...layout, tabs, panes, focus, ...patch };
    update(next);
    if (!detached) savePreference(key, JSON.stringify(next));
  }
  function open(id, split = false) {
    const next = panes.slice(), index = next.includes(id) ? next.indexOf(id) : split && next.length === 1 ? 1 : focus;
    next[index] = id;
    save({ tabs: [...new Set([...tabs, id])], panes: next, focus: index });
    toggle(false);
    controls.setQuery('');
    requestAnimationFrame(() => container.current?.querySelector('[data-focused=true] .desk-screen')?.focus());
  }
  function close(id) {
    save({ tabs: tabs.filter(t => t !== id), panes: panes.filter(t => t !== id), focus: 0 });
  }
  function move(id, index) {
    if (!tabs.includes(id)) return;
    const next = tabs.filter(t => t !== id);
    next.splice(index, 0, id);
    save({ tabs: next });
  }
  useEffect(() => {
    const change = () => display(!document.hidden);
    change();
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => {
    if (detached) return;
    function shortcut(event) {
      if (event.metaKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggle(true);
        search.current?.querySelector('input')?.focus();
      }
      if (!event.ctrlKey || ![']','['].includes(event.key) || !tabs.length) return;
      event.preventDefault();
      open(tabs[(tabs.indexOf(current) + (event.key === ']' ? 1 : -1) + tabs.length) % tabs.length]);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  return <section ref={container} className={'desk desk-sessions' + (embedded ? ' embedded' : '')}>
    {!detached && <>
      <div className="desk-title">
        {!embedded && <div className="desk-tools"><h2>Sessions</h2><WorkspacePicker workspace={workspace}/></div>}
        <Launcher state={state} workspaceId={scope?.id} opened={open} fail={fail}/>
      </div>
      <div className="desk-tools" ref={search} onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search' && page.items.length) open(page.items[0].id);
        if (event.key === 'Escape') toggle(false);
      }}>
        <ListControls controls={controls} sorts={sorts} searchLabel="Search sessions" placeholder="Search sessions · ⌘K"/>
        <button aria-expanded={browse} onClick={() => { toggle(!browse); controls.setQuery(''); }}>All sessions · {items.length}</button>
        {chats.filter(s => s.working).slice(0, 3).map(s =>
          <button key={s.id} onClick={() => open(s.id)}><span className="session-label">{s.activity} · {s.name}</span></button>)}
        {panes.length === 1 && items.length > 1 && <button onClick={() => open(items.find(s => s.id !== current).id, true)}>Split</button>}
        {panes.length === 2 && <>
          <input type="range" aria-label="Pane size" min="25" max="75" value={layout.ratio ?? 50}
            onChange={event => save({ ratio: Number(event.target.value) })}/>
          <button onClick={() => save({ vertical: !layout.vertical })}>{layout.vertical ? 'Side by side' : 'Stack'}</button>
          <button onClick={() => save({ panes: panes.slice().reverse(), focus: 1 - focus })}>Swap panes</button>
          <button onClick={() => save({ panes: [current], focus: 0 })}>Single pane</button>
        </>}
      </div>
      {(browse || controls.query) && <div className="session-results">
        {!matches.length && <p>No matching sessions.</p>}
        {page.items.map(s => <div className="desk-row" key={s.id}>
          <button onClick={() => open(s.id)}>{s.profile} · {s.name}</button>
          <small>{s.project} {s.activity}</small>
          {panes.length === 1 && current !== s.id && <button onClick={() => open(s.id, true)}>Open beside</button>}
        </div>)}
        <Pager paged={page}/>
      </div>}
      {tabs.length > 0 && <div className="desk-tabs" aria-label="Open sessions">
        {tabs.map((id, index) => {
          const s = byId.get(id);
          return <button key={id} draggable aria-pressed={current === id} title={s.name}
            onDragStart={e => e.dataTransfer.setData('application/dispatch-session', id)}
            onDragOver={e => e.preventDefault()} onDrop={e => move(e.dataTransfer.getData('application/dispatch-session'), index)}
            onClick={() => open(id)}>
            <span className="session-label">{s.profile} · {s.name}</span><span className="session-status">{s.activity}</span>
          </button>;
        })}
        {tabs.indexOf(current) > 0 && <button onClick={() => move(current, tabs.indexOf(current) - 1)}>Move left</button>}
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
    {panes.length ? <div style={{ '--pane-ratio': layout.ratio ?? 50 }} className={'session-panes' + (layout.vertical ? ' stacked' : '')}>
      {panes.map((id, index) => <SessionPane key={id} session={byId.get(id)} focused={focus === index}
        focus={() => { if (index !== focus) save({ focus: index }); }} close={() => close(id)} visible={visible} fail={fail}/>)}
    </div> : <div className="desk-empty"><SquareTerminal size={28}/>
      <strong>{detached ? 'Session unavailable' : 'Open a native CLI or a task conversation'}</strong>
      {!detached && <span>Terminal processes keep running when you leave. Ctrl+[ and Ctrl+] switch tabs.</span>}
      <Link href={detached ? '/sessions' : '/'}>{detached ? 'All sessions' : 'Back to Home'}</Link>
    </div>}
  </section>;
}

export function Sessions({ embedded = false }) {
  const workspace = useDesktopWorkspace(), { state } = useWorkspace();
  const detached = !embedded && new URLSearchParams(location.search).get('id');
  const source = detached ? { state: { ...state, sessions: state.sessions ?? [] } } : workspace;
  return <SessionDesk key={detached || workspace.scope?.id || 'all'} workspace={source} embedded={embedded} detached={detached}/>;
}
