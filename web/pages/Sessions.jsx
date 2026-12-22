import { Screen } from '@/components/TerminalScreen';
import { DiffTile } from '@/components/run/DiffTile';
import { FilesTile } from '@/components/run/FilesTile';
import { ChecksTile } from '@/components/run/ChecksTile';
import { BrowserTile } from '@/components/run/LiveBrowser';
import { lineReference } from '@/lib/diff.mjs';
import { activeStatuses } from '@/lib/board.mjs';
import { preferenceNow, setPreference } from '@/lib/server-preferences';
import { validSessionLayout } from '../../src/preferences.mjs';
import { Tooltip } from '@/components/IconButton';
import { SessionLauncher, modes } from '@/components/SessionLauncher';
import { SessionPanes, LayoutMenu, useSessionLayout } from '@/components/SessionLayout';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, GitCompare, FolderOpen, ListChecks, MessageSquare, Globe, ShieldAlert, Columns2, Ellipsis, GripVertical, Search, SquareTerminal, X } from 'lucide-react';
import { api, Link, preference, navigate, useWorkspace } from '@/lib/workspace';
import { ChatTile } from '@/components/run/ChatTile';
import { Lightbox } from '@/components/run/Artifacts';
import { appendReference } from '@/components/run/RunComposer';
import { useDraft, useRunHistory, useRunStream, useLiveDiff } from '@/lib/run-hooks';
import { blockedQuestion } from './Run';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
function Conversation({ id, panel, switchTo, continued }) {
  const { state } = useWorkspace();
  const { run, setRun, error } = useRunStream(id), { history } = useRunHistory(id, panel === 'chat');
  const live = useLiveDiff(id, run, panel === 'diff' || panel === 'files');
  const [draft, setDraft] = useDraft('dispatch-followup-' + id);
  const [preview, show] = useState(null), composerRef = useRef(null), answerRef = useRef(null);
  if (!run) return <p>{error || 'Opening conversation…'}</p>;
  function reference(line) {
    setDraft(value => appendReference(value, lineReference(line)));
    switchTo('chat');
  }
  return <div className={'session-chat panel-' + panel}>
    {panel === 'diff' ? <DiffTile run={run} live={live} onReference={reference}/> :
      panel === 'files' ? <FilesTile live={live} onReference={reference}/> :
      panel === 'browser' ? <BrowserTile run={run} onOpenArtifact={show}/> :
      panel === 'checks' ? <ChecksTile run={run}/> :
      <ChatTile run={run} history={history} labels={state.labels} request={run.interactions?.find(i => i.status === 'pending')}
      question={blockedQuestion(run)} draft={draft} setDraft={setDraft} composerRef={composerRef}
      answerRef={answerRef} onContinue={continued} onUpdate={setRun} onOpenArtifact={show}/>}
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
    const saved = preferenceNow('desktop.sessions')[key] ?? JSON.parse(preference('desk.tabs.' + key));
    if (validSessionLayout(saved)) return saved;
  } catch { /* Fresh layout */ }
  return { tabs: [], panes: [], focus: 0, vertical: false };
}

const panelNames = { chat: 'Chat', terminal: 'Terminal', diff: 'Diff', browser: 'Preview', files: 'Files', checks: 'Checks' };
const panelIcons = { chat: MessageSquare, terminal: SquareTerminal, diff: GitCompare, browser: Globe, files: FolderOpen, checks: ListChecks };
function SessionPane({ session, restart, continued, focused, focus, close, fail, visible, panel, switchTo, drag, expand }) {
  const { state } = useWorkspace();
  const [options, toggle] = useState(false);
  const id = session.chat ? session.id : session.runId;
  const run = id && state.runs.find(item => item.id === id);
  const native = session.chat ? state.sessions?.find(item => item.runId === id) : session;
  const available = { chat: run, terminal: native, diff: run?.worktree, browser: run?.preview, files: run?.worktree, checks: run?.hasChecks };
  const selected = available[panel] ? panel : session.chat ? 'chat' : 'terminal';
  const [ending, confirm] = useState(false), [name, rename] = useState(null);
  async function control(data) {
    try {
      await api('/api/terminals/' + session.id, data);
      if (data.close) close();
      rename(null);
      refresh();
    } catch (error) { fail(error.message); }
  }
  if (session.disconnected) return <section className="session-pane" data-focused={focused} onPointerDown={focus} onFocus={focus}>
    <div className="desk-empty">
      <SquareTerminal size={26}/><strong>{session.name} · {session.profile}</strong>
      <span>Terminal disconnected. No commands were replayed.</span>
      <div className="desk-tools"><button onClick={restart}>Reopen…</button><button onClick={close}>Close tab</button></div>
    </div>
  </section>;
  return <section className="session-pane" data-focused={focused} onPointerDown={focus} onFocus={focus}>
    <header className="desk-tools session-toolbar">
      {expand && <span className="pane-grip" {...drag} title={session.name + ' · Drag to move, return to the tab strip or double-click to expand'}
        onDoubleClick={expand}><GripVertical size={15}/><span>{session.name} · {session.profile}</span></span>}
      {Object.entries(panelNames).map(([key, label]) => {
        const Icon = panelIcons[key];
        return available[key] && <Tooltip key={key} label={label}>
          <button aria-label={label} aria-pressed={selected === key} onClick={() => switchTo(key)}>
            <Icon size={16}/>{selected === key && <span>{label}</span>}
          </button>
        </Tooltip>;
      })}
      {native?.access === 'full' && <span className="access-warning"><ShieldAlert size={15}/>Full access</span>}
      <span className="compose-space"/>
      <a href={'/sessions?id=' + session.id + '&panel=' + selected} aria-label="Pop out" title="Pop out" target="_blank" rel="noreferrer"><ArrowUpRight size={16}/></a>
      <button title="Session options" aria-label="Session options" aria-expanded={options} onClick={() => toggle(!options)}><Ellipsis size={16}/></button>
    </header>
    {options && <div className="desk-tools session-options">
      <small>{session.profile} · {session.activity} {session.access && '· ' + modes[session.access]}</small>
      {(session.chat || session.runId) && <Link href={'/runs/' + (session.runId ?? session.id)}>Open task & evidence</Link>}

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
    </div>}
    {visible && (selected === 'terminal' ? <Screen key={native.id} session={native}/> :
      <Conversation continued={continued} key={id} id={id} panel={selected} switchTo={switchTo}/>)}
  </section>;
}

function SessionDesk({ workspace, embedded, detached }) {
  const { scope, state } = workspace;
  const key = scope?.id || 'all';
  const params = new URLSearchParams(location.search);
  const requested = params.get('open');
  const linkedTerminal = state.sessions.find(s => s.runId === requested && s.status === 'running');
  const destination = linkedTerminal?.id ?? requested;
  const [restore, reopen] = useState(null);
  const [layout, update] = useState(() => detached ? { tabs: [detached], panes: [detached], focus: 0 } : readLayout(key));
  const [error, fail] = useState(''), [visible, display] = useState(true);
  const [browse, toggle] = useState(params.has('live')), controls = useListControls(sorts);
  const [target, setTarget] = useState(params.get('worktree'));
  const [launch, configure] = useState(Boolean(target || params.has('new')));
  const search = useRef(null), container = useRef(null);
  const openIds = new Set([...layout.tabs, destination]);
  const nativeIds = new Set(state.sessions.map(s => s.id));
  const linked = new Set(state.sessions.map(s => s.runId));
  const missing = (layout.terminals ?? []).filter(t => !nativeIds.has(t.id))
    .map(t => ({ ...t, disconnected: true, activity: 'Disconnected' }));
  const chats = state.runs.filter(r => openIds.has(r.id) ||
    (!r.supersededBy && !linked.has(r.id) && activeStatuses.has(r.status))).map(r => ({
    chat: true, createdAt: r.createdAt, id: r.id, profile: r.provider || 'Chat', name: r.title, project: r.project?.name,
    activity: r.pendingRequest || r.status === 'blocked' ? 'Waiting' : state.labels[r.status] || r.status,
  }));
  const items = [...state.sessions, ...missing, ...chats];
  const byId = new Map(items.map(s => [s.id, s]));
  const tabs = [...new Set([...layout.tabs, ...state.sessions.map(s => s.id)])].filter(id => byId.has(id));
  const background = chats.filter(chat => !openIds.has(chat.id));
  const panes = layout.panes.filter(id => byId.has(id));
  if (!panes.length && !detached && tabs.length) panes.push(tabs.at(-1));
  const focus = panes[layout.focus] ? layout.focus : 0;
  const current = panes[focus];
  const matches = filterSort(items, { query: controls.query, compare: controls.compare,
    matches: (s, q) => textMatches([s.name, s.profile, s.activity, s.project], q) });
  const page = usePage(matches, 10, controls.query + controls.sort);
  function save(patch) {
    const next = { ...layout, tabs, panes, focus, ...patch };
    if (!detached) {
      const ids = new Set(next.tabs);
      next.views = Object.fromEntries(Object.entries(next.views ?? {}).filter(([id]) => ids.has(id)));
      next.terminals = (patch.terminals ?? [...state.sessions, ...missing]).filter(t => ids.has(t.id))
        .map(({ id, profile, name, projectId, runId }) => ({ id, profile, name, projectId, runId }));
      setPreference('desktop.sessions', { ...preferenceNow('desktop.sessions'), [key]: next }).then(ok => {
        if (!ok) fail('Could not save the layout to the desktop service.');
      });
    }
    update(next);
  }
  function open(id, split = false, extra = {}) {
    const next = panes.slice(), index = next.includes(id) ? next.indexOf(id) : split && next.length === 1 ? 1 : focus;
    next[index] = id;
    place(id, { panes: next, focus: index, ...extra });
  }
  function place(id, change) {
    save({ tabs: [...new Set([...tabs, id])], ...change });
    toggle(false);
    configure(false);
    setTarget(null);
    reopen(null);
    controls.setQuery('');
    requestAnimationFrame(() => container.current?.querySelector('[data-focused=true] .desk-screen')?.focus());
  }
  function launched(session, split) {
    const terminals = [...state.sessions, ...missing, session];
    if (!restore) return open(session.id, split, { terminals });
    const replace = id => id === restore.id ? session.id : id;
    place(session.id, { tabs: tabs.map(replace), panes: panes.map(replace), terminals });
  }
  useEffect(() => {
    if (detached) return;
    if (params.has('new') || target) history.replaceState(null, '', '/sessions');
    if (requested && byId.has(destination)) {
      const panel = params.get('panel') || (linkedTerminal && 'chat');
      open(destination, false, Object.hasOwn(panelNames, panel) ? { views: { ...layout.views, [destination]: panel } } : {});
      history.replaceState(null, '', '/sessions');
    } else if (requested) fail('Session unavailable in this workspace.');
    else if (tabs.length && !preferenceNow('desktop.sessions')[key]) save({});
  }, [requested, key]);
  useEffect(() => {
    container.current?.querySelector('[data-session-tab][aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  const { surface, preview, stacked, narrow, dragProps } = useSessionLayout({ panes, tabs, ratio: layout.ratio, vertical: layout.vertical, place, move });
  function showSessions() {
    toggle(true);
    requestAnimationFrame(() => search.current?.querySelector('input')?.focus());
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
      if (launch || document.querySelector('[role="dialog"]')) return;
      if (event.metaKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        toggle(false);
        configure(true);
      }
      if (event.metaKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        showSessions();
      }
      if (!event.ctrlKey || ![']','['].includes(event.key) || !tabs.length) return;
      event.preventDefault();
      open(tabs[(tabs.indexOf(current) + (event.key === ']' ? 1 : -1) + tabs.length) % tabs.length]);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  const launcher = <SessionLauncher open={launch} onChange={next => { configure(next); if (next) toggle(false); else { reopen(null); setTarget(null); } }}
    state={state} workspaceId={scope?.id} opened={launched} restore={restore} initialFolder={restore?.runId ?? target} canSplit={!restore && panes.length === 1}/>;
  return <section ref={container} className={'desk desk-sessions' + (embedded ? ' embedded' : '')}>
    {!detached && <>
      <div className="desk-title">
        {!embedded && <div className="desk-tools"><h2>Sessions</h2>{workspace.groups.length > 0 && <WorkspacePicker workspace={workspace}/>}</div>}
        <div className="desk-tools session-actions">
          <button aria-label="All sessions" aria-expanded={browse} title="Search sessions (⌘F)" onClick={() => { controls.setQuery(''); if (browse) toggle(false); else showSessions(); }}>
            <Search size={18}/>{items.length > 0 && <span>{items.length}</span>}
          </button>
          {panes.length > 0 && launcher}
        </div>
      </div>
      {background.length > 0 && <div className="desk-tools"><button onClick={showSessions}>{background.length} in background · View sessions</button></div>}
      {browse && <div className="desk-tools" ref={search} onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search' && page.items.length) open(page.items[0].id);
        if (event.key === 'Escape') { controls.setQuery(''); toggle(false); }
      }}>
        <ListControls controls={controls} sorts={sorts} searchLabel="Search sessions" placeholder="Search sessions · ⌘F"/>
      </div>}
      {browse && <div className="session-results">
        {!matches.length && <p>No matching sessions.</p>}
        {page.items.map(s => <div className="desk-row" key={s.id}>
          <button className="session-result" {...(current && dragProps(s.id))} onClick={() => open(s.id)}
            title={current ? 'Drag to a pane or edge' : undefined}>
            {current && <GripVertical size={15}/>}<span>{s.profile} · {s.name}</span>
          </button>
          <small>{s.project} {s.activity}</small>
          {panes.length === 1 && current !== s.id && <button aria-label={'Open beside · ' + s.name} title="Open beside"
            onClick={() => open(s.id, true)}><Columns2 size={16}/></button>}
        </div>)}
        <Pager paged={page}/>
      </div>}
      {tabs.length > 0 && <div className="session-strip">
        <div className="desk-tabs" aria-label="Open sessions">
          {tabs.map((id, index) => {
            const s = byId.get(id);
            return <button key={id} {...dragProps(id)} aria-pressed={current === id} data-visible={panes.includes(id)}
              title={s.name + ' · Drag to an edge to split or onto a pane to move'}
              data-session-tab={id} data-insert={preview?.index === index ? preview.side : undefined}
              onClick={() => open(id)}>
              <i data-activity={s.activity}/><span className="session-label">{s.name} · {s.profile}</span><span className="session-status">{s.activity}</span>
            </button>;
          })}
        </div>
        <LayoutMenu panes={panes} tabs={tabs} current={current} vertical={layout.vertical} narrow={narrow} save={save} move={move} browse={showSessions}/>
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
    {panes.length ? <SessionPanes surface={surface} preview={preview} stacked={stacked} ratio={layout.ratio} save={save}>
      {panes.map((id, index) => <SessionPane key={id} session={byId.get(id)} focused={focus === index}
        restart={() => { reopen(byId.get(id)); configure(true); }}
        continued={next => {
          refresh();
          if (detached) return navigate('/sessions?id=' + next + '&panel=chat', { replace: true });
          const replace = tab => tab === id ? next : tab;
          place(next, { panes: panes.map(replace), tabs: tabs.map(replace), views: { ...layout.views, [next]: 'chat' } });
        }}
        drag={dragProps(id, true)} expand={panes.length === 2 ? () => save({ panes: [id], focus: 0 }) : null}
        panel={layout.views?.[id] ?? (detached && new URLSearchParams(location.search).get('panel'))}
        switchTo={panel => save({ views: { ...layout.views, [id]: panel } })}
        focus={() => { if (index !== focus) save({ focus: index }); }} close={() => close(id)} visible={visible} fail={fail}/>)}
    </SessionPanes> : <div className="desk-empty session-empty">
      <SquareTerminal size={36} strokeWidth={1.5}/>
      {detached ? <><strong>Session unavailable</strong><Link href="/sessions">All sessions</Link></> : <>
        <strong>Open a terminal</strong>
        <span>Start a CLI or open a conversation from Home.</span>
        {launcher}
        <Link href="/#tasks">View all work</Link>
      </>}
    </div>}
  </section>;
}

export function Sessions({ embedded = false }) {
  const workspace = useDesktopWorkspace(), { state } = useWorkspace();
  const [query, change] = useState(location.search);
  useEffect(() => {
    const read = () => change(location.search);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const detached = !embedded && new URLSearchParams(query).get('id');
  const open = new URLSearchParams(query).get('open');
  const outside = open && workspace.scope && ![...workspace.state.runs, ...workspace.state.sessions].some(item => item.id === open) &&
    [...state.runs, ...(state.sessions ?? [])].some(item => item.id === open);
  useEffect(() => { if (outside) workspace.choose(''); }, [outside]);
  const source = detached || outside ? { ...workspace, scope: null, state: { ...state, projects: workspace.projects, sessions: state.sessions ?? [] } } : workspace;
  return <SessionDesk key={query + (source.scope?.id || 'all')} workspace={source} embedded={embedded} detached={detached}/>;
}
