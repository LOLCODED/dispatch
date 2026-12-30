import { SkeletonLines } from '@/components/ui/skeleton';
import { Problem } from '@/components/ui/notice';
import { DiffTile } from '@/components/run/DiffTile';
import { PanelViews, panelLooks } from '@/components/run/PanelViews';
import { ChecksTile } from '@/components/run/ChecksTile';
import { BrowserTile } from '@/components/run/LiveBrowser';
import { lineReference } from '@/lib/diff.mjs';
import { usePreferences } from '@/lib/preferences';
import { matches as matchesKey, tileIndex, usesCommandModifier } from '@/lib/keybinds.mjs';
import { adoptLayout, keepCurrent, leaves, named, placeTab, single, restoreLayout, replacePanel, placePanel, prune } from '../../src/session-layout.mjs';
import { preferenceNow, preferencesSaved, setPreference, usePreference } from '@/lib/server-preferences';
import { validSessionLayout } from '../../src/preferences.mjs';
import { SessionLauncher } from '@/components/SessionLauncher';
import { RecentSessions, SessionHistory, useCliSessions } from '@/components/CliSessions';
import { IconButton } from '@/components/IconButton';
import { GoneTerminals } from '@/components/GoneTerminals';
import { withoutTerminals } from '@/lib/terminal-gone.mjs';
import { describe, outdated, useGone, useRecoverable, useResume, useStartedTerminals } from '@/lib/terminal-restore';
import { TerminalTiles } from '@/components/TerminalTiles';
import { terminalPath, useTerminals } from '@/lib/terminals';
import { StartScreen } from '@/components/ui/start-screen';
import { closePopout, dropTab, tabsAddress, useEndedTerminals, useTabWindows } from '@/lib/popouts';
import { TabsElsewhere, TabWindowButton, SessionPanes, SessionTab, middleClickCloses, SessionPane, panelNames, panelIcons, evidence, evidencePanel, LayoutMenu, useSessionLayout } from '@/components/SessionLayout';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, FileText, FlaskConical, MessageSquare, Columns2, GripVertical, History, Plus, Search, SquareTerminal, X } from 'lucide-react';
import { api, Link, preference, savePreference, navigate, useWorkspace } from '@/lib/workspace';
import { ChatTile } from '@/components/run/ChatTile';
import { Lightbox } from '@/components/run/Artifacts';
import { appendReference } from '@/components/run/RunComposer';
import { useDraft, useRunHistory, useRunStream, useLiveDiff } from '@/lib/run-hooks';
import { blockedQuestion } from './Run';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';
import { appShortcut, appShortcutLabel } from '@/lib/shell.mjs';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
function WorkPanel({ id, panel, onReference }) {
  const { state } = useWorkspace(), [view, setView] = useState(panel === 'checks' ? 'checks' : 'diff');
  const { run, setRun, error } = useRunStream(id), { history } = useRunHistory(id, panel === 'chat');
  const live = useLiveDiff(id, run, evidencePanel(panel) === 'diff' && view === 'diff');
  const draftKey = 'dispatch-followup-' + id;
  const [draft, setDraft] = useDraft(draftKey);
  const [preview, show] = useState(null), composerRef = useRef(null), answerRef = useRef(null);
  if (!run) return error ? <Problem>{error}</Problem> : <SkeletonLines label="Opening the conversation"/>;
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
  const changes = [
    { id: 'diff', title: 'Files', icon: FileText, render: () => <DiffTile run={run} live={live} onReference={referenceLine}/> },
    { id: 'checks', title: 'Checks', icon: FlaskConical, render: () => <ChecksTile run={run}/> },
  ];
  return <div className={'session-chat panel-' + evidencePanel(panel)}>
    {evidencePanel(panel) === 'diff' ? <PanelViews title={panelLooks.changes.title} views={changes} value={view} onChange={setView}/> :
      panel === 'browser' ? <BrowserTile run={run} onOpenArtifact={show}/> :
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


export function DetachedPanel({ id, panel }) {
  const [selected, select] = useState(Object.hasOwn(evidence, evidencePanel(panel)) ? panel : 'chat');
  const shown = evidencePanel(selected), Icon = panelIcons[shown] ?? MessageSquare;
  return <main className="tile">
    <header className="tile-bar">
      <span className="tile-title"><Icon size={14} aria-hidden="true"/>{evidence[shown] ?? 'Chat'}</span>
      <a href={'/chat/' + id} aria-label="Open full conversation" title="Open full conversation"><ArrowUpRight size={16}/></a>
    </header>
    <WorkPanel key={id} id={id} panel={selected} onReference={() => {
      select('chat');
      history.replaceState(null, '', '/chat/' + id + '?panel=chat');
    }}/>
  </main>;
}

const tabNameLength = 60;

function NewTab({ close }) {
  return <div className="new-tab" {...middleClickCloses}><span aria-current="page">New tab</span>{close && <IconButton className="session-dismiss" label="Close the new tab" icon={X} onClick={close}/>}</div>;
}

function CliScreen({ screen, choices, earlier: { scope, ...earlier }, reading, read }) {
  const { problem, ...found } = useCliSessions(scope), { sessions } = found;
  if (screen === 'history') return <><Problem>{problem}</Problem>{sessions?.length === 0 ? <div className="desk-empty"><History size={36} strokeWidth={1.5} aria-hidden="true"/><strong>No earlier sessions</strong></div> : !problem && <SessionHistory {...found} chosen={reading} choose={read} {...earlier}/>}</>;
  return <div className="cli-page" data-alone={problem || sessions?.length === 0 ? '' : undefined}>
    <StartScreen title="Open a terminal"><TerminalTiles {...choices}/></StartScreen>
    <Problem>{problem}</Problem>
    <RecentSessions {...found} onRead={read} {...earlier}/>
  </div>;
}

function SessionDesk({ workspace, embedded, detached, tabs }) {
  const { scope } = workspace, [ended, end] = useEndedTerminals();
  const [started, begin] = useStartedTerminals(workspace.state.sessions);
  const state = { ...workspace.state, sessions: [...workspace.state.sessions, ...started].filter(({ id }) => !ended.includes(id)) };
  const key = scope?.id || 'all';
  const params = new URLSearchParams(location.search);
  const requested = params.get('open');
  const linkedTerminal = state.sessions.find(s => s.runId === requested && s.status === 'running');
  const destination = linkedTerminal?.id ?? requested;
  const [placement, splitAt] = useState(null);
  const [layout, update] = useState(() => detached ? { groups: [single(detached)], current: detached } : tabs ? { ...readLayout(key), current: tabs.split(',')[0] } : readLayout(key));
  const [mine, hold] = useState(() => tabs ? tabs.split(',') : []);
  const [error, fail] = useState(''), [visible, display] = useState(true);
  const [browse, toggle] = useState(params.has('live')), controls = useListControls(sorts);
  const [target, setTarget] = useState(params.get('worktree'));
  const [launch, configure] = useState(Boolean(target)), [asked, turnTo] = useState(params.has('new') ? 'new' : null), [reading, read] = useState(null);
  const [renaming, startRename] = useState(null);
  const [zoom, maximize] = useState(null);
  const search = useRef(null), container = useRef(null);
  const hover = usePreference('runs.tileFocus') === 'hover', stroke = usePreference('runs.tileStroke') === 'on';
  const { keybinds } = usePreferences();
  const openIds = new Set(layout.groups.flatMap(g => leaves(g.tree)));
  const nativeIds = new Set(state.sessions.map(s => s.id));
  const { missing, gone, resume } = useRecoverable((layout.terminals ?? []).filter(t => !nativeIds.has(t.id) && !ended.includes(t.id)));
  // Older layouts can contain run IDs alongside terminals. Keep only native
  // sessions and saved terminal descriptors, preserving the remaining splits.
  const items = [...state.sessions, ...missing];
  const byId = new Map(items.map(s => [s.id, s]));
  const { popped, claim, offer, giveBack } = useTabWindows({ scope: key, held: detached ? [detached] : tabs ? mine : null, accepts: !detached, taken: takeTab,
    lost: ids => detached ? ids.includes(detached) && closePopout(detached) : hold(held => held.filter(id => !ids.includes(id))),
    returned: ([id]) => update(here => ({ ...here, current: id })) });
  const inWindow = Boolean(detached || tabs), shown = group => detached || (tabs ? leaves(group.tree).some(id => mine.includes(id)) : !leaves(group.tree).every(id => popped.has(id)));
  const kept = prune(layout.groups, id => byId.has(id)), loose = detached ? [] : state.sessions.filter(({ id }) => !openIds.has(id) && (!tabs || mine.includes(id))).map(({ id }) => single(id));
  const groups = named([...kept, ...loose], id => byId.get(id)), strip = groups.filter(shown), elsewhere = inWindow ? 0 : groups.length - strip.length;
  const { current: own } = adoptLayout(layout, { groups }), place = useRef(Infinity);
  const active = strip.find(g => g.focus === own) ?? strip[Math.min(place.current, strip.length - 1)];
  const current = active?.focus, panes = active ? leaves(active.tree) : [], held = strip.flatMap(g => leaves(g.tree));
  const shared = usePreference('desktop.sessions')[key], saved = new Set(shared?.terminals?.map(({ id }) => id));
  const [lost, dismissLost] = useGone(inWindow ? [] : gone.filter(({ id }) => saved.has(id)));
  const [follows, follow] = useState(Boolean(tabs)), opened = useRef(false);
  // The last change of a window can arrive just after the news that it closed.
  useEffect(() => { if (popped.size) follow(true); }, [popped.size]);
  useEffect(() => { if (!detached && follows && shared?.groups) update(here => adoptLayout(here, shared)); }, [shared, follows]);
  useEffect(() => { if (active) place.current = strip.indexOf(active); }, [current, strip.length]);
  useEffect(() => {
    if (!tabs) return;
    if (!active) { if (opened.current) preferencesSaved().then(() => window.close()); return; }
    opened.current = true;
    hold(before => [...new Set([...before, ...held])]);
    history.replaceState(null, '', tabsAddress([...new Set([current, ...held])], key));
  }, [current, held.join()]);
  const matches = filterSort(items, { query: controls.query, compare: controls.compare,
    matches: (s, q) => textMatches([s.name, s.profile, s.activity, s.project, s.device?.name,
      groups.find(g => g.name && leaves(g.tree).includes(s.id))?.name], q) });
  const page = usePage(matches, 10, controls.query + controls.sort);
  function save(patch) {
    const next = { ...layout, groups, current: current ?? null, ...patch }, saved = preferenceNow('desktop.sessions');
    if (!detached) {
      const ids = new Set(next.groups.flatMap(g => leaves(g.tree)));
      next.views = Object.fromEntries(Object.entries(next.views ?? {}).filter(([id, panel]) => ids.has(id) && Object.hasOwn(panelNames, evidencePanel(panel))));
      if (next.names) next.names = Object.fromEntries(Object.entries(next.names).filter(([id]) => ids.has(id)));
      next.terminals = (patch.terminals ?? [...state.sessions, ...missing]).filter(t => ids.has(t.id) && !t.at)
        .map(describe);
      setPreference('desktop.sessions', { ...saved, [key]: { ...next, current: keepCurrent(next.groups, tabs ? saved[key]?.current : next.current) } }).then(ok => {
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
  function bringHere(id, position) {
    if (tabs) hold(before => [...new Set([...before, id])]);
    else if (popped.has(id)) claim(position ? [id] : leaves(groups.find(g => leaves(g.tree).includes(id)).tree));
  }
  function open(id, position = null, extra = {}) {
    bringHere(id, position);
    if (position && groups.some(g => leaves(g.tree).includes(position.target))) {
      const next = placePanel(groups, id, position.target, position.edge, position.wholeTab);
      save({ groups: next, current: id, ...extra });
    } else if (groups.some(g => leaves(g.tree).includes(id))) focusPanel(id, extra);
    else save({ groups: [...groups, single(id)], current: id, ...extra });
    maximize(null);
    toggle(false);
    configure(false);
    turnTo(null);
    splitAt(null);
    setTarget(null);
    controls.setQuery('');
    focusScreen();
  }
  function launched(session, name) {
    const terminals = [...state.sessions, ...missing, session];
    begin(session);
    if (name && !placement && !groups.some(g => leaves(g.tree).includes(session.id))) return open(session.id, null, { terminals, groups: [...groups, { ...single(session.id), name: name.slice(0, tabNameLength).trim() }] });
    open(session.id, placement?.target === session.id ? null : placement, { terminals });
  }
  function continued(id, session) {
    if (id === session.id) return;
    begin(session);
    if (tabs) hold(before => [...new Set([...before, session.id])]);
    const next = replacePanel(groups, id, session.id), view = layout.views?.[id];
    save({ groups: next, current: current === id ? session.id : current ?? null, terminals: [...state.sessions, ...missing, session], ...(view && { views: { ...layout.views, [session.id]: view } }) });
  }
  function showSession(id) {
    read(id);
    turnTo('history');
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
      open(destination, null, Object.hasOwn(panelNames, evidencePanel(panel)) ? { views: { ...layout.views, [destination]: panel } } : {});
      history.replaceState(null, '', '/sessions');
    } else if (requested) {
      const timer = setTimeout(() => fail('Session unavailable in this workspace.'), 5000);
      return () => clearTimeout(timer);
    } else if (groups.length && !preferenceNow('desktop.sessions')[key]?.groups) save({});
  }, [requested, key, byId.has(destination)]);
  useEffect(() => {
    container.current?.querySelector('[data-session-tab][data-active=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  const { surface, preview, narrow, dragProps } = useSessionLayout({ panes, tabs: strip.map(g => leaves(g.tree)[0]), outsideLabel: !detached && (tabs || popped.size ? 'Move to another window' : 'Open in its own window'), drop });
  function showSessions() {
    toggle(true);
    requestAnimationFrame(() => search.current?.querySelector('input')?.focus());
  }
  // Keep saved restart labels in sync with renames from any window.
  useEffect(() => {
    if (!detached && layout.terminals?.some(t => nativeIds.has(t.id) && outdated(t, byId.get(t.id)))) save({});
  }, [workspace.state.sessions]);
  const rename = (group, name) => save({ groups: groups.map(g => g === group ? { ...g, name } : g) });
  async function renameTerminal(id, name) {
    fail('');
    const { disconnected } = byId.get(id);
    if (disconnected) return save({ terminals: [...state.sessions, ...missing].map(t => t.id === id ? { ...t, name } : t) });
    try { await api(terminalPath(byId.get(id)), { name }); refresh(); }
    catch (error) { fail(error.message); }
  }
  async function close(ids) {
    fail('');
    const removed = new Set();
    setPreference('desktop.sessions', withoutTerminals(preferenceNow('desktop.sessions'), ids));
    await preferencesSaved();
    for (const id of ids) {
      try {
        if (nativeIds.has(id)) await api(terminalPath(byId.get(id)), { close: true });
        removed.add(id);
      } catch (error) { fail(error.message); break; }
    }
    end([...removed]);
    const next = prune(groups, id => !removed.has(id));
    const kept = next.find(g => leaves(g.tree).some(id => panes.includes(id))), left = next.filter(shown), remaining = kept ?? left[strip.indexOf(active)] ?? left.at(-1);
    save({ groups: next, current: remaining?.focus ?? null });
    maximize(null);
    refresh();
  }
  const move = (from, to) => save({ groups: placeTab(groups, strip[from].focus, to, shown) });
  const apart = id => [...prune(groups, other => other !== id), single(id)];
  function separate(id, index = -1) {
    const next = placeTab(apart(id), id, index < 0 ? strip.indexOf(active) + 1 : index, shown);
    const remaining = next.find(g => leaves(g.tree).some(other => other !== id && panes.includes(other)));
    save({ groups: next, current: remaining?.focus ?? id });
    maximize(null);
  }
  async function dragOut(id, kind, point) {
    const alone = kind === 'grip' && panes.length > 1, next = alone ? apart(id) : groups;
    const ids = leaves(next.find(g => leaves(g.tree).includes(id)).tree);
    if (await offer(ids, next) || (tabs && !alone && strip.length === 1)) return;
    if (alone) separate(id);
    else save({});
    dropTab(tabsAddress(ids, key), point);
  }
  function takeTab({ ids, groups: offered }, { x, y }) {
    const row = container.current?.querySelector('.desk-tabs'), box = row?.getBoundingClientRect();
    const before = box && y < box.bottom ? [...row.querySelectorAll('[data-session-tab]')].filter(tab => { const { left, width } = tab.getBoundingClientRect(); return left + width / 2 < x; }).length : strip.length;
    if (tabs) hold(held => [...new Set([...held, ...ids])]);
    save({ groups: placeTab(offered, ids[0], before, shown), current: offered.find(g => leaves(g.tree).includes(ids[0])).focus });
    maximize(null);
    focusScreen();
  }
  function bringBack() {
    claim(groups.filter(g => !shown(g)).flatMap(g => leaves(g.tree)));
  }
  function drop(id, kind, position) {
    if (position.out) return dragOut(id, kind, position.out);
    if (position.separate) return separate(id, position.index);
    if (position.index != null) return move(strip.findIndex(g => leaves(g.tree)[0] === id), position.index);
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
      if (event.key === 'Escape' && asked && active && !launch && !event.defaultPrevented && !event.target.value) return turnTo(null);
      if (launch || document.querySelector('[role="dialog"],[role="alertdialog"]') || event.target.closest?.('.session-rename')) return;
      if (appShortcut(event, 't')) {
        event.preventDefault();
        toggle(false);
        turnTo('new');
      }
      if (!tabs && appShortcut(event, 'f')) {
        event.preventDefault();
        showSessions();
      }
      if (event.ctrlKey && [']','['].includes(event.key) && strip.length) {
        event.preventDefault();
        open(strip[(strip.indexOf(active) + (event.key === ']' ? 1 : -1) + strip.length) % strip.length].focus);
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
    else { setTarget(null); splitAt(null); }
  }} state={state} scope={scope} opened={launched} onRead={id => { configure(false); splitAt(null); showSession(id); }} initialFolder={target} panel={placement}/>;
  const choices = { state, workspaceId: scope?.id, projectId: byId.get(current)?.projectId, onOpened: launched, onMore: () => configure(true) };
  const screen = detached ? null : asked ?? (active ? null : tabs ? null : 'new');
  const earlier = { workspaceId: scope?.id, scope, onOpened: launched };
  useResume(screen || detached ? [] : panes.map(id => byId.get(id)), scope?.id, resume, continued);
  return <section ref={container} className={'desk desk-sessions' + (embedded ? ' embedded' : '')}>
    {!inWindow && <>
      <div className="desk-title">
        {!embedded && <div className="desk-tools"><h2>CLI</h2>{workspace.groups.length > 0 && <WorkspacePicker workspace={workspace}/>}</div>}
        <div className="desk-tools session-actions">
          <button aria-label="All sessions" aria-expanded={browse} title={`Search sessions (${appShortcutLabel('F')})`} onClick={() => { controls.setQuery(''); if (browse) toggle(false); else showSessions(); }}>
            <Search size={18}/>{items.length > 0 && <span>{items.length}</span>}
          </button>
        </div>
      </div>
      {browse && <div className="desk-tools" ref={search} onKeyDown={event => {
        if (event.key === 'Enter' && event.target.type === 'search' && page.items.length) open(page.items[0].id);
        if (event.key === 'Escape') { controls.setQuery(''); toggle(false); }
      }}>
        <ListControls controls={controls} sorts={sorts} searchLabel="Search sessions" placeholder={`Search sessions · ${appShortcutLabel('F')}`}/>
      </div>}
      {browse && <div className="session-results">
        {!matches.length && <p>No matching sessions.</p>}
        {page.items.map(s => <div className="desk-row" key={s.id}>
          <button className="session-result" {...(current && dragProps(s.id, 'result'))} onClick={() => open(s.id)}
            title={current ? 'Drag to a pane or edge' : undefined}>
            {current && <GripVertical size={15}/>}<span>{s.profile} · {s.name}</span>
          </button>
          <small>{s.device?.name ?? s.project} {s.activity}</small>
          {current && !panes.includes(s.id) && <button aria-label={'Open beside · ' + s.name} title="Open beside"
            onClick={() => open(s.id, { target: current, edge: narrow ? 'bottom' : 'right' })}><Columns2 size={16}/></button>}
        </div>)}
        <Pager paged={page}/>
      </div>}
    </>}
    {(active || screen) && !detached && <div className="session-strip">
      <div className="desk-tabs" aria-label="Open sessions">
        {strip.map(group => {
          const ids = leaves(group.tree), sessions = ids.map(id => byId.get(id));
          return <SessionTab key={ids[0]} sessions={sessions} name={group.name} active={!screen && active === group}
            drag={dragProps(ids[0], ids.length > 1 ? 'group' : 'tab')}
            select={() => open(group.focus)} rename={name => rename(group, name)} close={() => close(ids)}/>;
        })}
        {screen === 'new' ? <NewTab close={active && (() => turnTo(null))}/> : <IconButton type="button" className="new-session" label="New tab" shortcut={appShortcutLabel('T')} icon={Plus} onClick={() => turnTo('new')}/>}
      </div>
      {!screen && <LayoutMenu rename={() => startRename(current)} index={strip.indexOf(active)} count={strip.length} tree={active.tree} narrow={narrow}
        change={change} separate={() => separate(current)} move={move} browse={tabs ? undefined : showSessions}/>}
      {!screen && <TabWindowButton address={tabsAddress(panes, key)} prepare={() => save({})} putBack={tabs && (() => giveBack(panes))}/>}
      <TabsElsewhere count={elsewhere} bringBack={bringBack} compact/>
      <IconButton className="cli-history-button" label="Earlier sessions" icon={History} aria-pressed={screen === 'history'} onClick={() => { read(null); turnTo(screen === 'history' ? null : 'history'); }}/>
    </div>}
    <GoneTerminals gone={lost} showEarlier={() => { read(null); turnTo('history'); }} onDismiss={() => { dismissLost(); save({}); }}/>
    <Problem>{error}</Problem>
    {screen ? <CliScreen screen={screen} choices={choices} earlier={earlier} reading={reading} read={showSession}/> : active ? <div ref={surface} className={'session-panes tiles' + (stroke ? '' : ' no-stroke')}>
      {(preview?.separate || preview?.out) && <div className="session-drops"><div data-area="whole"><span>{preview.label}</span></div></div>}
      <SessionPanes tree={zoom && panes.includes(zoom) ? zoom : active.tree} narrow={narrow} change={change}
        render={id => <SessionPane key={id} session={byId.get(id)} focused={current === id} hover={hover} preview={preview}
          retry={() => resume.retry(id)}
          drag={dragProps(id, 'grip')} expand={panes.length > 1 ? () => expand(id) : null}
          detached={Boolean(detached)}
          renaming={renaming === id} rename={name => renameTerminal(id, name)} renamed={() => startRename(null)}
          add={!detached && { ...dragProps(id, 'add'), onClick: () => newPanel(id) }} close={() => close([id])}
          panel={layout.views?.[id] ?? (detached && new URLSearchParams(location.search).get('panel'))}
          switchTo={panel => focusPanel(id, { views: { ...layout.views, [id]: panel } })}
          focus={() => { if (current !== id) focusPanel(id); }} visible={visible}>
          {panel => <WorkPanel key={byId.get(id).runId} id={byId.get(id).runId} panel={panel}/>}
        </SessionPane>}/>
    </div> : <div className="desk-empty session-empty">
      <SquareTerminal size={36} strokeWidth={1.5}/><strong>Session unavailable</strong><Link href="/sessions">Open CLI</Link>
    </div>}
    {!detached && launcher}
  </section>;
}

export function Sessions({ embedded = false }) {
  const workspace = useDesktopWorkspace(), { state } = useWorkspace(), terminals = useTerminals();
  const [query, change] = useState(location.search);
  useEffect(() => {
    const read = () => change(location.search);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const params = new URLSearchParams(location.search);
  const detached = !embedded && params.get('id'), tabs = !embedded && !detached && params.get('tabs'), place = params.get('in');
  const open = params.get('open'), target = detached || open, panel = params.get('panel');
  // Resolve old task deep links before mounting the terminal manager, which
  // would otherwise save its layout or change the selected workspace.
  const native = target && (terminals.find(s => s.id === target) ??
    terminals.find(s => s.runId === target && s.status === 'running'));
  const runId = target && (native?.runId ?? state.runs.find(r => r.id === target)?.id);
  const redirect = runId && (!native || panel === 'chat' || detached && Object.hasOwn(evidence, evidencePanel(panel)))
    ? '/chat/' + runId + (detached ? '?panel=' + (Object.hasOwn(evidence, evidencePanel(panel)) ? panel : 'chat') : '') : null;
  useEffect(() => { if (redirect) navigate(redirect, { replace: true }); }, [redirect]);
  const outside = !redirect && open && workspace.scope && native && !workspace.state.sessions.some(item => item.id === native.id);
  useEffect(() => { if (outside) workspace.choose(''); }, [outside]);
  if (redirect) return null;
  const source = detached || tabs || outside ? { ...workspace, scope: tabs && place !== 'all' ? { id: place } : null, state: { ...state, projects: workspace.projects, sessions: terminals } } : workspace;
  return <SessionDesk key={query + (source.scope?.id || 'all')} workspace={source} embedded={embedded} detached={detached} tabs={tabs}/>;
}
