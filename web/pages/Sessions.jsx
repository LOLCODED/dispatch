import { Screen } from '@/components/TerminalScreen';
import { DiffTile } from '@/components/run/DiffTile';
import { FilesTile } from '@/components/run/FilesTile';
import { ChecksTile } from '@/components/run/ChecksTile';
import { BrowserTile } from '@/components/run/LiveBrowser';
import { lineReference } from '@/lib/diff.mjs';
import { usePreferences } from '@/lib/preferences';
import { matches as matchesKey, tileIndex, usesCommandModifier } from '@/lib/keybinds.mjs';
import { leaves, single, restoreLayout, replacePanel, placePanel, prune } from '../../src/session-layout.mjs';
import { preferenceNow, setPreference, usePreference } from '@/lib/server-preferences';
import { validSessionLayout } from '../../src/preferences.mjs';
import { Tooltip } from '@/components/IconButton';
import { SessionLauncher, modes } from '@/components/SessionLauncher';
import { SessionPanes, SessionTab, CloseSessions, LayoutMenu, useSessionLayout } from '@/components/SessionLayout';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, GitCompare, FolderOpen, ListChecks, MessageSquare, Globe, ShieldAlert, Columns2, GripVertical, Plus, Search, SquareTerminal } from 'lucide-react';
import { api, Link, preference, savePreference, navigate, useWorkspace } from '@/lib/workspace';
import { ChatTile } from '@/components/run/ChatTile';
import { Lightbox } from '@/components/run/Artifacts';
import { appendReference } from '@/components/run/RunComposer';
import { useDraft, useRunHistory, useRunStream, useLiveDiff } from '@/lib/run-hooks';
import { blockedQuestion } from './Run';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
function WorkPanel({ id, panel, onReference }) {
  const { state } = useWorkspace();
  const { run, setRun, error } = useRunStream(id), { history } = useRunHistory(id, panel === 'chat');
  const live = useLiveDiff(id, run, panel === 'diff' || panel === 'files');
  const draftKey = 'dispatch-followup-' + id;
  const [draft, setDraft] = useDraft(draftKey);
  const [preview, show] = useState(null), composerRef = useRef(null), answerRef = useRef(null);
  if (!run) return <p>{error || 'Opening conversation…'}</p>;
  function reference(text) {
    if (answerRef.current) return answerRef.current(text);
    if (panel === 'chat') return setDraft(current => appendReference(current, text));
    const value = appendReference(preference(draftKey), text);
    if (onReference) {
      setDraft(value);
      onReference();
    } else {
      savePreference(draftKey, value);
      navigate('/chat/' + id);
    }
  }
  const referenceLine = line => reference(lineReference(line));
  return <div className={'session-chat panel-' + panel}>
    {panel === 'diff' ? <DiffTile run={run} live={live} onReference={referenceLine}/> :
      panel === 'files' ? <FilesTile live={live} onReference={referenceLine}/> :
      panel === 'browser' ? <BrowserTile run={run} onOpenArtifact={show}/> :
      panel === 'checks' ? <ChecksTile run={run}/> :
      <ChatTile run={run} history={history} labels={state.labels} request={run.interactions?.find(i => i.status === 'pending')}
      question={blockedQuestion(run)} draft={draft} setDraft={setDraft} composerRef={composerRef}
      answerRef={answerRef} onContinue={next => navigate('/chat/' + next + '?panel=chat', { replace: true })} onUpdate={setRun} onOpenArtifact={show}/>}
    <Lightbox preview={preview} onClose={() => show(null)} onNavigate={show} onReference={reference}/>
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
    if (validSessionLayout(saved)) return restoreLayout(saved);
  } catch { /* Fresh layout */ }
  return { groups: [], current: null };
}

const evidence = { diff: 'Diff', browser: 'Preview', files: 'Files', checks: 'Checks' };
const panelNames = { terminal: 'Terminal', ...evidence };
const panelIcons = { terminal: SquareTerminal, diff: GitCompare, browser: Globe, files: FolderOpen, checks: ListChecks };

export function DetachedPanel({ id, panel }) {
  const [selected, select] = useState(Object.hasOwn(evidence, panel) ? panel : 'chat');
  const Icon = panelIcons[selected] ?? MessageSquare;
  return <main className="tile">
    <header className="tile-bar">
      <span className="tile-title"><Icon size={14} aria-hidden="true"/>{evidence[selected] ?? 'Chat'}</span>
      <a href={'/chat/' + id} aria-label="Open full conversation" title="Open full conversation"><ArrowUpRight size={16}/></a>
    </header>
    <WorkPanel key={id} id={id} panel={selected} onReference={() => {
      select('chat');
      history.replaceState(null, '', '/chat/' + id + '?panel=chat');
    }}/>
  </main>;
}

function SessionPane({ session, restart, focused, focus, visible, panel, switchTo, drag, expand, add, close, preview, hover }) {
  const { state } = useWorkspace();
  const id = session.runId;
  const run = id && state.runs.find(item => item.id === id);
  const available = { terminal: true, diff: run?.worktree, browser: run?.preview, files: run?.worktree, checks: run?.hasChecks };
  const selected = Object.hasOwn(available, panel) && available[panel] ? panel : 'terminal';
  const title = session.name + ' · ' + session.profile;
  function enter(event) {
    if (event.pointerType !== 'mouse' || event.buttons || document.querySelector('[role="dialog"],[role="alertdialog"],.session-rename')) return;
    if (document.activeElement?.matches('textarea, input, [contenteditable=true]')) return;
    const screen = event.currentTarget.querySelector('.desk-screen');
    if (screen || document.activeElement?.matches('.desk-screen')) (screen ?? event.currentTarget).focus({ preventScroll: true });
    else focus();
  }
  return <section className={'tile session-pane' + (focused && expand ? ' is-focused' : '')}
    data-pane-id={session.id} data-focused={focused} aria-label={title} tabIndex={-1}
    onPointerEnter={hover ? enter : undefined} onPointerDown={focus} onFocus={focus}>
    <header className="desk-tools session-toolbar">
      {expand && <span className="pane-grip tile-title" {...drag}
        title={title + ' · ' + session.activity + ' · Drag to move or double-click to expand'}
        onDoubleClick={expand}><GripVertical size={14}/><i data-activity={session.activity}/><span>{title}</span></span>}
      {!session.disconnected && (!expand || run) && Object.entries(panelNames).map(([key, label]) => {
        const Icon = panelIcons[key];
        return available[key] && <Tooltip key={key} label={label}>
          <button aria-label={label} aria-pressed={selected === key} onClick={() => switchTo(key)}>
            <Icon size={16}/>{selected === key && !expand && <span>{label}</span>}
          </button>
        </Tooltip>;
      })}
      {session.access === 'full' && <span className="access-warning"><ShieldAlert size={15}/>Full access</span>}
      <span className="compose-space"/>
      {id && <Tooltip label="Open chat">
        <Link href={'/chat/' + id} aria-label="Open chat"><MessageSquare size={16}/></Link>
      </Tooltip>}
      {add && <button aria-label="New panel" title="New panel · Drag to an edge to split" {...add}><Plus size={17}/></button>}
      {!session.disconnected && <a href={selected === 'terminal' ? '/sessions?id=' + session.id + '&panel=terminal' : '/chat/' + id + '?panel=' + selected} aria-label="Pop out" title="Pop out" target="_blank" rel="noreferrer"><ArrowUpRight size={16}/></a>}
      {expand && <CloseSessions sessions={[session]} name={session.name} close={close}/>}
    </header>
    {session.disconnected ? <div className="desk-empty">
      <SquareTerminal size={26}/><strong>{title}</strong>
      <span>Terminal disconnected. No commands were replayed.</span>
      <button onClick={restart}>Reopen…</button>
    </div> : visible && (selected === 'terminal' ? <Screen key={session.id} session={session}/> :
      <WorkPanel key={id} id={id} panel={selected}/>)}
    {preview?.target === session.id && <div className="session-drops">
      <div data-area={preview.edge || 'whole'}><span>{preview.label}</span></div>
    </div>}
  </section>;
}

function SessionDesk({ workspace, embedded, detached }) {
  const { scope, state } = workspace;
  const key = scope?.id || 'all';
  const params = new URLSearchParams(location.search);
  const requested = params.get('open');
  const linkedTerminal = state.sessions.find(s => s.runId === requested && s.status === 'running');
  const destination = linkedTerminal?.id ?? requested;
  const [restore, reopen] = useState(null), [placement, splitAt] = useState(null);
  const [layout, update] = useState(() => detached ? { groups: [single(detached)], current: detached } : readLayout(key));
  const [error, fail] = useState(''), [visible, display] = useState(true);
  const [browse, toggle] = useState(params.has('live')), controls = useListControls(sorts);
  const [target, setTarget] = useState(params.get('worktree'));
  const [launch, configure] = useState(Boolean(target || params.has('new')));
  const [zoom, maximize] = useState(null);
  const search = useRef(null), container = useRef(null);
  const hover = usePreference('runs.tileFocus') === 'hover', stroke = usePreference('runs.tileStroke') === 'on';
  const { keybinds } = usePreferences();
  const openIds = new Set(layout.groups.flatMap(g => leaves(g.tree)));
  const nativeIds = new Set(state.sessions.map(s => s.id));
  const missing = (layout.terminals ?? []).filter(t => !nativeIds.has(t.id))
    .map(t => ({ ...t, disconnected: true, activity: 'Disconnected' }));
  // Older layouts can contain run IDs alongside terminals. Keep only native
  // sessions and saved terminal descriptors, preserving the remaining splits.
  const items = [...state.sessions, ...missing];
  const byId = new Map(items.map(s => [s.id, s]));
  const groups = prune(layout.groups, id => byId.has(id));
  if (!detached) for (const { id } of state.sessions) if (!openIds.has(id)) groups.push(single(id));
  const active = groups.find(g => leaves(g.tree).includes(layout.current)) ?? groups.at(-1);
  const current = active?.focus, panes = active ? leaves(active.tree) : [];
  const matches = filterSort(items, { query: controls.query, compare: controls.compare,
    matches: (s, q) => textMatches([s.name, s.profile, s.activity, s.project,
      groups.find(g => g.name && leaves(g.tree).includes(s.id))?.name], q) });
  const page = usePage(matches, 10, controls.query + controls.sort);
  function save(patch) {
    const next = { ...layout, groups, current: current ?? null, ...patch };
    if (!detached) {
      const ids = new Set(next.groups.flatMap(g => leaves(g.tree)));
      next.views = Object.fromEntries(Object.entries(next.views ?? {}).filter(([id, panel]) => ids.has(id) && Object.hasOwn(panelNames, panel)));
      if (next.names) next.names = Object.fromEntries(Object.entries(next.names).filter(([id]) => ids.has(id)));
      next.terminals = (patch.terminals ?? [...state.sessions, ...missing]).filter(t => ids.has(t.id))
        .map(({ id, profile, name, projectId, runId }) => ({ id, profile, name, projectId, runId }));
      setPreference('desktop.sessions', { ...preferenceNow('desktop.sessions'), [key]: next }).then(ok => {
        if (!ok) fail('Could not save the layout to the desktop service.');
      });
    }
    update(next);
  }
  function focusPanel(id, extra = {}) {
    save({ groups: groups.map(g => leaves(g.tree).includes(id) ? { ...g, focus: id } : g), current: id, ...extra });
  }
  function focusScreen() {
    requestAnimationFrame(() => {
      const panel = container.current?.querySelector('[data-pane-id][data-focused=true]');
      if (panel && !container.current.querySelector('.session-rename')) (panel.querySelector('.desk-screen') ?? panel).focus({ preventScroll: true });
    });
  }
  function open(id, position = null, extra = {}) {
    if (position && groups.some(g => leaves(g.tree).includes(position.target))) {
      const next = placePanel(groups, id, position.target, position.edge, position.wholeTab);
      save({ groups: next, current: id, ...extra });
    } else if (groups.some(g => leaves(g.tree).includes(id))) focusPanel(id, extra);
    else save({ groups: [...groups, single(id)], current: id, ...extra });
    maximize(null);
    toggle(false);
    configure(false);
    splitAt(null);
    setTarget(null);
    reopen(null);
    controls.setQuery('');
    focusScreen();
  }
  function launched(session) {
    const terminals = [...state.sessions, ...missing, session];
    if (!restore) return open(session.id, placement, { terminals });
    open(session.id, null, { groups: replacePanel(groups, restore.id, session.id), terminals });
  }
  function newPanel(target, edge = narrow ? 'bottom' : 'right') {
    splitAt({ target, edge });
    toggle(false);
    configure(true);
  }
  useEffect(() => {
    if (detached) return;
    if (params.has('new') || target) history.replaceState(null, '', '/sessions');
    if (requested && byId.has(destination)) {
      const panel = params.get('panel') || 'terminal';
      open(destination, null, Object.hasOwn(panelNames, panel) ? { views: { ...layout.views, [destination]: panel } } : {});
      history.replaceState(null, '', '/sessions');
    } else if (requested) fail('Session unavailable in this workspace.');
    else if (groups.length && !preferenceNow('desktop.sessions')[key]?.groups) save({});
  }, [requested, key]);
  useEffect(() => {
    container.current?.querySelector('[data-session-tab][data-active=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  const { surface, preview, narrow, dragProps } = useSessionLayout({ panes, tabs: groups.map(g => leaves(g.tree)[0]), drop });
  function showSessions() {
    toggle(true);
    requestAnimationFrame(() => search.current?.querySelector('input')?.focus());
  }
  // Keep saved restart labels in sync with renames from any window.
  useEffect(() => {
    if (!detached && layout.terminals?.some(t => nativeIds.has(t.id) && byId.get(t.id).name !== t.name)) save({});
  }, [state.sessions]);
  async function rename(group, name) {
    fail('');
    if (typeof group.tree !== 'string') return save({ groups: groups.map(g => g === group ? { ...g, name } : g) });
    const { id, disconnected } = byId.get(group.focus);
    if (disconnected) return save({ terminals: [...state.sessions, ...missing].map(t => t.id === id ? { ...t, name } : t) });
    try { await api('/api/terminals/' + id, { name }); refresh(); }
    catch (error) { fail(error.message); }
  }
  async function close(ids) {
    fail('');
    const removed = new Set();
    for (const id of ids) {
      try {
        if (nativeIds.has(id)) await api('/api/terminals/' + id, { close: true });
        removed.add(id);
      } catch (error) { fail(error.message); break; }
    }
    const next = prune(groups, id => !removed.has(id));
    const remaining = next.find(g => leaves(g.tree).some(id => panes.includes(id))) ?? next[groups.indexOf(active)] ?? next.at(-1);
    save({ groups: next, current: remaining?.focus ?? null });
    maximize(null);
    refresh();
  }
  function move(from, to) {
    const next = groups.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    save({ groups: next });
  }
  function separate(id, index = -1) {
    const next = prune(groups, other => other !== id);
    next.splice(index < 0 ? groups.indexOf(active) + 1 : index, 0, single(id));
    const remaining = next.find(g => leaves(g.tree).some(other => other !== id && panes.includes(other)));
    save({ groups: next, current: remaining?.focus ?? id });
    maximize(null);
  }
  function drop(id, kind, position) {
    if (position.separate) return separate(id, position.index);
    if (position.index != null) return move(groups.findIndex(g => leaves(g.tree)[0] === id), position.index);
    if (kind === 'add') return newPanel(position.target, position.edge);
    const group = groups.find(g => leaves(g.tree).includes(id));
    open(kind === 'group' ? group.focus : id, { ...position, wholeTab: kind === 'group' });
  }
  function change(tree) {
    save({ groups: groups.map(g => g === active ? { ...g, tree } : g) });
  }
  function expand(id) {
    focusPanel(id);
    maximize(zoom === id ? null : id);
    focusScreen();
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
      if (launch || document.querySelector('[role="dialog"],[role="alertdialog"]') || event.target.closest?.('.session-rename')) return;
      if (event.metaKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        toggle(false);
        configure(true);
      }
      if (event.metaKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        showSessions();
      }
      if (event.ctrlKey && [']','['].includes(event.key) && groups.length) {
        event.preventDefault();
        open(groups[(groups.indexOf(active) + (event.key === ']' ? 1 : -1) + groups.length) % groups.length].focus);
        return;
      }
      if (panes.length < 2 || event.target.closest?.('input, textarea, [contenteditable]')) return;
      const id = panes[tileIndex(event, keybinds.tileFocus)];
      const full = matchesKey(event, keybinds.fullScreen) &&
        (usesCommandModifier(keybinds.fullScreen) || !event.target.closest?.('.desk-screen'));
      if (id || full) {
        event.preventDefault();
        event.stopPropagation();
        if (id) open(id);
        else expand(current);
      }
    }
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  });
  const launcher = <SessionLauncher open={launch} onChange={next => {
    configure(next);
    if (next) toggle(false);
    else { reopen(null); setTarget(null); splitAt(null); }
  }} state={state} workspaceId={scope?.id} opened={launched} restore={restore} initialFolder={restore?.runId ?? target} panel={placement}/>;
  return <section ref={container} className={'desk desk-sessions' + (embedded ? ' embedded' : '')}>
    {!detached && <>
      <div className="desk-title">
        {!embedded && <div className="desk-tools"><h2>CLI</h2>{workspace.groups.length > 0 && <WorkspacePicker workspace={workspace}/>}</div>}
        <div className="desk-tools session-actions">
          <button aria-label="All sessions" aria-expanded={browse} title="Search sessions (⌘F)" onClick={() => { controls.setQuery(''); if (browse) toggle(false); else showSessions(); }}>
            <Search size={18}/>{items.length > 0 && <span>{items.length}</span>}
          </button>
          {active && launcher}
        </div>
      </div>
      {browse && <div className="desk-tools" ref={search} onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search' && page.items.length) open(page.items[0].id);
        if (event.key === 'Escape') { controls.setQuery(''); toggle(false); }
      }}>
        <ListControls controls={controls} sorts={sorts} searchLabel="Search sessions" placeholder="Search sessions · ⌘F"/>
      </div>}
      {browse && <div className="session-results">
        {!matches.length && <p>No matching sessions.</p>}
        {page.items.map(s => <div className="desk-row" key={s.id}>
          <button className="session-result" {...(current && dragProps(s.id, 'result'))} onClick={() => open(s.id)}
            title={current ? 'Drag to a pane or edge' : undefined}>
            {current && <GripVertical size={15}/>}<span>{s.profile} · {s.name}</span>
          </button>
          <small>{s.project} {s.activity}</small>
          {current && !panes.includes(s.id) && <button aria-label={'Open beside · ' + s.name} title="Open beside"
            onClick={() => open(s.id, { target: current, edge: narrow ? 'bottom' : 'right' })}><Columns2 size={16}/></button>}
        </div>)}
        <Pager paged={page}/>
      </div>}
    </>}
    {active && <div className="session-strip">
      <div className="desk-tabs" aria-label="Open sessions">
        {groups.map((group, index) => {
          const ids = leaves(group.tree), sessions = ids.map(id => byId.get(id));
          const name = group.name || (ids.length === 1 ? sessions[0].name : sessions.map(s => s.profile).join(' + '));
          return <SessionTab key={ids[0]} sessions={sessions} name={name} active={active === group}
            access={modes[sessions[0].access]} drag={!detached && dragProps(ids[0], ids.length > 1 ? 'group' : 'tab')}
            insert={preview?.index === index ? preview.side : undefined}
            select={() => open(group.focus)} rename={name => rename(group, name)} close={() => close(ids)}/>;
        })}
      </div>
      {!detached && <LayoutMenu index={groups.indexOf(active)} count={groups.length} tree={active.tree} narrow={narrow}
        change={change} separate={() => separate(current)} move={move} browse={showSessions}/>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {active ? <div ref={surface} className={'session-panes tiles' + (stroke ? '' : ' no-stroke')}>
      {preview?.separate && <div className="session-drops"><div data-area="whole"><span>{preview.label}</span></div></div>}
      <SessionPanes tree={zoom && panes.includes(zoom) ? zoom : active.tree} narrow={narrow} change={change}
        render={id => <SessionPane key={id} session={byId.get(id)} focused={current === id} hover={hover} preview={preview}
          restart={() => { reopen(byId.get(id)); configure(true); }}
          drag={dragProps(id, 'grip')} expand={panes.length > 1 ? () => expand(id) : null}
          add={!detached && { ...dragProps(id, 'add'), onClick: () => newPanel(id) }} close={() => close([id])}
          panel={layout.views?.[id] ?? (detached && new URLSearchParams(location.search).get('panel'))}
          switchTo={panel => focusPanel(id, { views: { ...layout.views, [id]: panel } })}
          focus={() => { if (current !== id) focusPanel(id); }} visible={visible}/>}/>
    </div> : <div className="desk-empty session-empty">
      <SquareTerminal size={36} strokeWidth={1.5}/>
      {detached ? <><strong>Session unavailable</strong><Link href="/sessions">Open CLI</Link></> : <>
        <strong>Open a terminal</strong>
        <span>Run a shell or start a coding agent.</span>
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
  const params = new URLSearchParams(location.search);
  const detached = !embedded && params.get('id');
  const open = params.get('open'), target = detached || open, panel = params.get('panel');
  // Resolve old task deep links before mounting the terminal manager, which
  // would otherwise save its layout or change the selected workspace.
  const native = target && (state.sessions?.find(s => s.id === target) ??
    state.sessions?.find(s => s.runId === target && s.status === 'running'));
  const runId = target && (native?.runId ?? state.runs.find(r => r.id === target)?.id);
  const redirect = runId && (!native || panel === 'chat' || detached && Object.hasOwn(evidence, panel))
    ? '/chat/' + runId + (detached ? '?panel=' + (Object.hasOwn(evidence, panel) ? panel : 'chat') : '') : null;
  useEffect(() => { if (redirect) navigate(redirect, { replace: true }); }, [redirect]);
  const outside = !redirect && open && workspace.scope && native && !workspace.state.sessions.some(item => item.id === native.id);
  useEffect(() => { if (outside) workspace.choose(''); }, [outside]);
  if (redirect) return null;
  const source = detached || outside ? { ...workspace, scope: null, state: { ...state, projects: workspace.projects, sessions: state.sessions ?? [] } } : workspace;
  return <SessionDesk key={query + (source.scope?.id || 'all')} workspace={source} embedded={embedded} detached={detached}/>;
}
