import { useEffect, useRef, useState } from 'react';
import { Popover } from 'radix-ui';
import { SquareTerminal } from 'lucide-react';
import { Tooltip } from '@/components/IconButton';
import { SessionPanes, SessionPane, useSessionLayout } from '@/components/SessionLayout';
import { TerminalStream } from '@/components/TerminalScreen';
import { api, preference, savePreference, useWorkspace } from '@/lib/workspace';
import { matches, tileIndex, usesCommandModifier } from '@/lib/keybinds.mjs';
import { usePreferences } from '@/lib/preferences';
import { usePreference } from '@/lib/server-preferences';
import { validSessionLayout } from '../../../src/preferences.mjs';
import { leaves, placePanel, shellGroup } from '../../../src/session-layout.mjs';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
const key = id => 'dispatch-chat-shells-' + id;
function savedLayout(run) {
  try {
    const saved = JSON.parse(preference(key(run.id)) || preference(key(run.previousRunId)));
    if (saved?.groups && validSessionLayout(saved)) return saved;
  } catch { /* No saved panels in this viewer. */ }
}

function Picker({ choices, sessions, open, busy }) {
  const allowed = choices.filter(d => !d.error);
  const running = d => sessions.some(s => s.status === 'running' && s.directoryId === d.id);
  const [selected, select] = useState(() => allowed.filter(d => !running(d)));
  const all = selected.length === allowed.length;
  return <form onSubmit={event => { event.preventDefault(); open(selected); }}>
    <header><strong>Working directories</strong>
      {allowed.length > 1 && <button type="button" onClick={() => select(all ? [] : allowed)}>{all ? 'Clear all' : 'Select all'}</button>}
    </header>
    {choices.map(item => <label key={item.id}>
      <input type="checkbox" checked={selected.includes(item)} disabled={Boolean(item.error) || busy}
        onChange={event => select(event.target.checked ? [...selected, item] : selected.filter(d => d !== item))}/>
      <span>{item.name} <small>· {item.kind}{running(item) && ' · Add another'}</small><small>{item.error || item.path}</small></span>
    </label>)}
    <footer><Popover.Close type="button">Cancel</Popover.Close>
      <button className="desk-primary" disabled={!selected.length || busy}>Open {selected.length === 1 ? 'shell' : selected.length + ' shells'}</button>
    </footer>
  </form>;
}

// Discovery is on demand. Only explicit operator gestures may create a PTY.
// A reload, a follow-up or a change of working directory can only reconnect.
export function useChatTerminal(run, layout, compact, covered) {
  const { state } = useWorkspace();
  const [saved] = useState(() => savedLayout(run));
  const [group, setGroup] = useState(saved?.groups[0]);
  const [sessions, setSessions] = useState([]);
  const [picker, choose] = useState(null);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const kept = useRef(run.id), pending = useRef(null), button = useRef(null), panel = useRef(null);
  const endpoint = '/api/runs/' + run.id + '/shells';
  const shown = layout.full ? layout.full === 'terminal' : compact ? layout.visible[0] === 'terminal' : layout.isOpen('terminal');
  const active = sessions.find(s => s.id === group?.focus);
  const current = (state.sessions ?? []).filter(s => sessions.some(item => item.id === s.id));
  const sessionKey = current.map(s => [s.id, s.status, s.name, s.activity].join('/')).join('|');
  function save(next, open = true) {
    setGroup(next);
    savePreference(key(run.id), JSON.stringify({ open, groups: next ? [next] : [], current: next?.focus ?? null }));
  }
  function hide() {
    save(group, false);
    layout.exitFull();
    layout.open('chat');
    layout.close('terminal');
    button.current?.focus();
  }
  function show() {
    layout.exitFull();
    if (compact) layout.focus('terminal');
    else layout.open('terminal');
    layout.setFocused('terminal');
  }
  function connect(items, position) {
    const next = shellGroup(group, items.map(s => s.id), position);
    setSessions(items);
    save(next, Boolean(next));
    if (next) show();
    else layout.close('terminal');
  }
  async function launch({ sessions, position }, selected) {
    const opened = await Promise.allSettled(selected.map(d => api(endpoint, { directoryId: d.id, additional: Boolean(position) })));
    if (!pending.current) return;
    const items = new Map(sessions.filter(s => s.status === 'running').map(s => [s.id, s]));
    const errors = [];
    opened.forEach((result, index) => {
      if (result.status === 'fulfilled') items.set(result.value.id, result.value);
      else errors.push(selected[index].name + ' · ' + result.reason.message);
    });
    connect([...items.values()], position);
    fail(errors.join(' '));
    refresh();
  }
  async function request(position, restore = false, selection) {
    if (pending.current) return;
    const token = pending.current = {};
    wait(true);
    fail('');
    choose(null);
    try {
      const data = selection ? picker : { ...await api(endpoint), position };
      if (pending.current !== token) return;
      const { directories, sessions } = data;
      if (selection) return await launch(data, selection);
      if (restore || (!position && sessions.some(s => s.status === 'running'))) {
        connect(sessions);
        if (restore && !sessions.length && shown) fail('No matching shells remain. Open Terminal to choose a working directory.');
      } else if (!directories.some(d => !d.error)) {
        fail(directories.map(d => d.error).join(' ') || 'No working directory is available yet. Retry after preparation.');
      } else if (directories.length === 1) await launch(data, directories);
      else choose(data);
    } catch (error) {
      if (restore) connect([]);
      fail(error.message);
    } finally {
      if (pending.current === token) { pending.current = null; wait(false); }
    }
  }
  useEffect(() => {
    if (state.desktop && saved?.open && !run.supersededBy && !run.worktreeRemovedAt) request(null, true);
    return () => { pending.current = null; };
  }, []);
  useEffect(() => {
    if (kept.current !== run.id && group) save(group, shown);
    kept.current = run.id;
  }, [run.id]);
  useEffect(() => {
    if (!sessions.length) return;
    if (current.length === sessions.length) setSessions(current);
    else if (shown) request(null, true);
  }, [sessionKey]);
  useEffect(() => {
    choose(null);
    if (sessions.length && shown && !run.supersededBy) request(null, true);
  }, [run.workspace, run.kind, run.worktreeRemovedAt]);
  async function close(id) {
    try {
      await api('/api/terminals/' + id, { close: true });
      connect(sessions.filter(s => s.id !== id));
      refresh();
    } catch (error) { fail(error.message); }
  }
  const toggle = () => picker ? choose(null) : shown ? hide() : request();
  const focus = () => shown ? panel.current?.querySelector('[data-focused=true] .desk-screen')?.focus() : request();
  function action(shortcut, side = 'bottom') {
    return <Popover.Root key="terminal" open={Boolean(picker)} onOpenChange={open => { if (!open) choose(null); }}>
      <Popover.Anchor asChild><span>
        <Tooltip label={(shown ? 'Hide Terminal · Keep shells running' : 'Open Terminal here') + ' · ' + shortcut}>
          <button type="button" ref={button} aria-pressed={shown} aria-label="Terminal" aria-keyshortcuts={shortcut}
            aria-expanded={Boolean(picker)} aria-haspopup="dialog" disabled={busy} className={'tile-toggle' + (active?.status === 'running' ? ' is-live' : '')}
            onClick={toggle}><SquareTerminal size={15}/><span className="walkthrough-tab-label">Terminal</span></button>
        </Tooltip>
      </span></Popover.Anchor>
      <Popover.Portal><Popover.Content className="desk shell-picker" aria-label="Open shells" side={side} align={side === 'left' ? 'start' : 'end'} sideOffset={6} collisionPadding={10}
        onCloseAutoFocus={event => { event.preventDefault(); button.current?.focus(); }}>
        {picker && <Picker choices={picker.directories} sessions={picker.sessions} open={selection => request(null, false, selection)} busy={busy}/>}
      </Popover.Content></Popover.Portal>
    </Popover.Root>;
  }
  return { title: 'Terminal', icon: SquareTerminal, action, focus, hide, error, clear: () => fail(''),
    render: () => !covered && active && <ShellPanes panel={panel} group={group} sessions={sessions} save={save} close={close} add={request}/> };
}

function ShellPanes({ panel, group, sessions, save, close, add }) {
  const [zoom, maximize] = useState(null), [visible, display] = useState(!document.hidden);
  const [width, resize] = useState(0);
  const { keybinds } = usePreferences();
  const hover = usePreference('runs.tileFocus') === 'hover', stroke = usePreference('runs.tileStroke') === 'on';
  const panes = leaves(group.tree), current = group.focus;
  const { surface, preview, dragProps, narrow } = useSessionLayout({ panes, tabs: [], drop, compact: width < (panes.length > 4 ? 900 : 520) });
  const tree = zoom && zoom === current ? zoom : group.tree;
  const ids = leaves(tree);
  function focus(id) {
    maximize(null);
    save({ ...group, focus: id });
    requestAnimationFrame(() => surface.current?.querySelector('[data-focused=true] .desk-screen')?.focus());
  }
  function expand(id) {
    focus(id);
    maximize(zoom === id ? null : id);
  }
  function drop(id, kind, position) {
    if (kind === 'add') return add(position);
    save(placePanel([group], id, position.target, position.edge)[0]);
    maximize(null);
  }
  useEffect(() => {
    const change = () => display(!document.hidden);
    document.addEventListener('visibilitychange', change);
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width));
    observer.observe(surface.current);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', change); };
  }, []);
  function shortcut(event) {
    if (!panel.current?.contains(event.target)) return;
    const index = tileIndex(event, keybinds.tileFocus);
    const step = event.ctrlKey && (event.key === ']' ? 1 : event.key === '[' ? -1 : 0);
    const id = step ? panes[(panes.indexOf(current) + step + panes.length) % panes.length] : panes[index];
    const full = panes.length > 1 && matches(event, keybinds.fullScreen) && usesCommandModifier(keybinds.fullScreen);
    if (index >= 0 || step || full) {
      event.preventDefault();
      event.stopPropagation();
      if (id) focus(id);
      else if (full) expand(current);
    }
  }
  return <div ref={panel} className="desk desk-sessions chat-shells" onKeyDownCapture={shortcut}>
    <div ref={surface} className={'session-panes tiles' + (stroke ? '' : ' no-stroke')}
      style={{ minHeight: narrow ? ids.length * 150 : 120 }}>
      {visible && <TerminalStream ids={ids}>
        <SessionPanes tree={tree} narrow={narrow} change={tree => save({ ...group, tree })}
          render={id => <SessionPane key={id} session={sessions.find(s => s.id === id)} shell="Operator shell"
            focused={id === current} focus={() => { if (id !== current) save({ ...group, focus: id }); }}
            hover={hover} preview={preview} visible drag={dragProps(id, 'grip')}
            expand={panes.length > 1 ? () => expand(id) : null} close={() => close(id)}
            add={{ ...dragProps(id, 'add'), onClick: () => add({ target: id, edge: narrow ? 'bottom' : 'right' }) }}/>}/>
      </TerminalStream>}
    </div>
  </div>;
}
