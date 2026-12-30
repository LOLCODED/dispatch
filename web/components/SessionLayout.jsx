import { Screen } from '@/components/TerminalScreen';
import { panelLooks } from '@/components/run/PanelViews';
import { Tooltip } from '@/components/IconButton';
import { Link, useWorkspace } from '@/lib/workspace';
import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/lib/tiles';
import { glide, hold, makeRoom, useGlide } from '@/lib/drag';
import { closePopout } from '@/lib/popouts';
import { profileIcon, profileName } from '@/lib/terminal-profiles';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { SkeletonLines } from '@/components/ui/skeleton';
import { MessageSquare, ShieldAlert, GripVertical, Plus, SquareTerminal, Columns2, LayoutPanelLeft, Pencil, PictureInPicture2, Rows2, Undo2, X } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import './tab-marks.css';

export function CloseSessions({ sessions, name, close, tab = false }) {
  const live = sessions.filter(s => s.status === 'running' && !s.disconnected);
  const action = live.length ? live.length === 1 ? 'End session' : 'End ' + live.length + ' sessions' : 'Close tab';
  const label = tab ? 'Close tab · ' + name : action + ' · ' + name + ' (' + sessions[0].profile + ')';
  const dismiss = <button className="session-dismiss" aria-label={label}
    title={label} onClick={live.length ? undefined : close}><X size={15}/></button>;
  if (!live.length) return dismiss;
  return <AlertDialog.Root>
    <AlertDialog.Trigger asChild>{dismiss}</AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="jump-overlay"/>
      <AlertDialog.Content className="session-launcher session-end">
        <AlertDialog.Title>{tab ? 'Close ' : 'End '}{name}?</AlertDialog.Title>
        <AlertDialog.Description>This stops {live.map(s => s.name + ' (' + s.profile + ')').join(', ')} in every window. Unsaved work may be lost.</AlertDialog.Description>
        <footer>
          <AlertDialog.Cancel>Keep running</AlertDialog.Cancel>
          <AlertDialog.Action onClick={close}>{action}</AlertDialog.Action>
        </footer>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}

function RenameField({ label, name, rename, done }) {
  return <input className="session-rename" aria-label={label} defaultValue={name} maxLength={80}
    autoFocus onFocus={event => event.target.select()}
    onBlur={event => {
      const next = event.target.value.trim();
      done();
      if (next && next !== name) rename(next);
    }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') event.currentTarget.value = '';
      event.currentTarget.blur();
    }}/>;
}

const placeOf = sessions => [...new Set(sessions.flatMap(({ device }) => device ? [`On ${device.name}`] : []))].join(', ');
const Mark = ({ profile }) => { const Icon = profileIcon(profile); return <Icon size={14} aria-hidden="true"/>; };

// The middle button closes a tab the way its close button does, so a running session still asks first.
export const middleClickCloses = {
  onMouseDown: event => { if (event.button === 1) event.preventDefault(); },
  onAuxClick: event => { if (event.button === 1 && event.currentTarget.contains(event.target)) event.currentTarget.querySelector('.session-dismiss')?.click(); },
};

export function SessionTab({ sessions, name, active, drag, select, rename, close }) {
  const [editing, edit] = useState(false);
  const tab = useRef(null);
  const activity = ['Waiting', 'Input likely', 'Running'].find(a => sessions.some(s => s.activity === a)) ?? sessions[0].activity;
  const inside = sessions.map(session => profileName(session.profile)).join(', ');
  const away = sessions.find(({ device }) => device)?.device, place = placeOf(sessions);
  const hint = [name, inside, place, activity,
    'Double-click or press F2 to rename', drag && 'Drag to split or move'].filter(Boolean).join(' · ');
  return <div className="session-tab" {...middleClickCloses} data-session-tab={sessions[0].id} data-active={active}>
    <button ref={tab} {...drag} aria-pressed={active} title={hint} aria-keyshortcuts="F2"
      onClick={event => { if (event.detail < 2) select(); }}
      onDoubleClick={() => edit(true)}
      onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); edit(true); } }}>
      <i data-activity={activity}/><span className="session-label">{name}</span>
      <span className="tab-marks">{sessions.slice(0, 5).map(session => <Mark key={session.id} profile={session.profile}/>)}{away && <DeviceIcon device={away}/>}</span><span className="sr-only">{[inside, place].filter(Boolean).join(', ')}</span>
    </button>
    {editing && <RenameField label="Tab name" name={name} rename={rename} done={() => { edit(false); tab.current?.focus(); }}/>}
    <CloseSessions tab sessions={sessions} name={name} close={close}/>
  </div>;
}

export function LayoutMenu({ index, count, tree, narrow, change, separate, move, browse, rename }) {
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label="Tab layout" title="Tab layout · Drag a tab to an edge to split"><LayoutPanelLeft size={17}/></DropdownMenuTrigger>
    <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (document.activeElement?.matches('.session-rename')) event.preventDefault(); }}>
      {browse && <DropdownMenuItem onSelect={browse}><Columns2 size={15}/>Choose session to split…</DropdownMenuItem>}
      <DropdownMenuItem onSelect={rename}><Pencil size={15}/>Rename this terminal</DropdownMenuItem>
      {typeof tree !== 'string' && <>
        {!narrow && <DropdownMenuItem onSelect={() => change({ ...tree, vertical: !tree.vertical })}>
          {tree.vertical ? <Columns2 size={15}/> : <Rows2 size={15}/>}{tree.vertical ? 'Side by side' : 'Stack'}
        </DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => change({ ...tree, a: tree.b, b: tree.a })}>Swap panes</DropdownMenuItem>
        <DropdownMenuItem onSelect={separate}>Move focused panel to new tab</DropdownMenuItem>
      </>}
      {index > 0 && <DropdownMenuItem onSelect={() => move(index, index - 1)}>Move tab left</DropdownMenuItem>}
      {index < count - 1 && <DropdownMenuItem onSelect={() => move(index, index + 1)}>Move tab right</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Divider({ ratio, save, stacked }) {
  const start = useRef(null);
  const clamp = value => Math.max(25, Math.min(75, Math.round(value)));
  function resize(event) {
    if (!start.current) return;
    const { origin, size, initial } = start.current;
    const delta = (stacked ? event.clientY : event.clientX) - origin;
    const next = clamp(initial + delta * 100 / size);
    event.currentTarget.parentElement.parentElement.style.setProperty('--pane-ratio', next);
    return next;
  }
  return <div className="session-divider tile-gutter" role="separator" tabIndex={0} aria-label="Pane size"
    aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-valuemin={25} aria-valuemax={75} aria-valuenow={ratio}
    title="Drag to resize · Double-click to balance"
    onPointerDown={event => {
      if (event.button !== 0) return;
      const el = event.currentTarget;
      el.setPointerCapture(event.pointerId);
      start.current = { initial: ratio, origin: stacked ? event.clientY : event.clientX,
        size: stacked ? el.parentElement.parentElement.clientHeight - 1 : el.parentElement.parentElement.clientWidth - 1 };
    }}
    onPointerMove={resize}
    onPointerUp={event => {
      if (start.current) save({ ratio: resize(event) });
      start.current = null;
    }}
    onLostPointerCapture={event => {
      if (start.current) event.currentTarget.parentElement.parentElement.style.setProperty('--pane-ratio', ratio);
      start.current = null;
    }}
    onDoubleClick={() => save({ ratio: 50 })}
    onKeyDown={event => {
      const keys = stacked ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (!keys.includes(event.key) && event.key !== 'Enter') return;
      event.preventDefault();
      save({ ratio: event.key === 'Enter' ? 50 : clamp(ratio + (event.key === keys[0] ? -5 : 5)) });
    }}/>;
}

const outside = ({ clientX, clientY }) => clientX < 0 || clientY < 0 || clientX > innerWidth || clientY > innerHeight;
const samePlace = (left, right) => ['target', 'edge', 'index', 'label'].every(key => left?.[key] === right?.[key]);

export function useSessionLayout({ drop, tabs, panes, outsideLabel, compact = false }) {
  const narrow = useMediaQuery('(max-width:760px)') || compact;
  const surface = useRef(null), start = useRef(null), moved = useRef(false);
  const [preview, show] = useState(null), beforeMove = useGlide(surface, 'data-pane-id');
  function at(event, id, kind) {
    if (outsideLabel && outside(event)) return kind === 'add' || kind === 'result' ? null : { label: outsideLabel, out: { x: event.screenX, y: event.screenY } };
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (target?.closest('.desk-tabs')) {
      if (kind === 'grip') return { label: 'Move to new tab', separate: true, index: tabs.indexOf(target.closest('[data-session-tab]')?.dataset.sessionTab) };
      const index = start.current?.room?.at({ x: event.clientX }) ?? -1;
      return index >= 0 && tabs[index] !== id ? { index } : null;
    }
    const panel = target?.closest('[data-pane-id]');
    if (!panel || !surface.current?.contains(panel)) return null;
    const focus = panel.dataset.paneId;
    if (kind !== 'add' && (focus === id || ((kind === 'tab' || kind === 'group') && panes.includes(id)))) return null;
    const rect = panel.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
    const vertical = narrow || Math.min(y, 1-y) < Math.min(x, 1-x);
    const pos = vertical ? y : x;
    const edge = Math.min(pos, 1-pos) < .25 ? (vertical ? pos < .5 ? 'top' : 'bottom' : pos < .5 ? 'left' : 'right')
      : kind === 'add' || kind === 'group' || kind === 'result' ? (narrow ? 'bottom' : 'right') : null;
    return { target: focus, edge, label: edge ? 'Split ' + edge : panes.includes(id) ? 'Swap panes' : 'Open here' };
  }
  function lift(origin, id, kind, source) {
    if (kind === 'grip') { origin.lifted = source.closest('[data-pane-id]'); return; }
    const tab = source.closest('[data-session-tab]');
    origin.held = hold(tab ?? source);
    if (tab) origin.room = makeRoom([...tab.parentElement.querySelectorAll('[data-session-tab]:not(.drag-held)')], 'x', tab.parentElement);
  }
  function follow({ lifted, held }, by) {
    held?.move(by);
    if (!lifted) return;
    lifted.dataset.lifted = 'true';
    lifted.style.translate = by.x + 'px ' + by.y + 'px';
  }
  function release(origin) {
    origin.room?.clear();
    origin.held?.land();
    origin.lifted?.removeAttribute('data-lifted');
    origin.lifted?.style.removeProperty('translate');
    start.current = null;
    show(null);
  }
  function cancel() {
    const origin = start.current;
    if (!origin) return;
    release(origin);
    if (origin.lifted && origin.by) glide(origin.lifted, origin.by);
  }
  function dragProps(id, kind = 'tab') {
    return {
      onPointerDown(event) {
        if (!event.isPrimary) return;
        moved.current = false;
        if (event.button !== 0 || event.pointerType === 'touch') return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
      },
      onPointerMove(event) {
        const origin = start.current;
        if (origin?.pointer !== event.pointerId) return;
        const by = { x: event.clientX - origin.x, y: event.clientY - origin.y };
        if (!moved.current && Math.hypot(by.x, by.y) < 5) return;
        if (!moved.current) lift(origin, id, kind, event.currentTarget);
        moved.current = true;
        origin.by = by;
        follow(origin, by);
        const next = at(event, id, kind);
        origin.room?.show(tabs.indexOf(id), next?.index ?? tabs.indexOf(id));
        if (!samePlace(next, preview)) show(next);
      },
      onPointerUp(event) {
        if (start.current?.pointer !== event.pointerId) return;
        const next = moved.current && at(event, id, kind);
        if (!next) return cancel();
        beforeMove();
        release(start.current);
        drop(id, kind, next);
      },
      onLostPointerCapture: cancel,
      onClickCapture(event) {
        if (moved.current && event.detail) event.stopPropagation();
      },
    };
  }
  useEffect(() => {
    function escape(event) {
      if (start.current && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, []);
  return { surface, preview, narrow, dragProps };
}

export function SessionPanes({ tree, narrow, change, render }) {
  if (typeof tree === 'string') return render(tree);
  const stacked = tree.vertical || narrow;
  const child = key => <SessionPanes tree={tree[key]} narrow={narrow} render={render}
    change={next => change({ ...tree, [key]: next })}/>;
  return <div className={'session-split' + (stacked ? ' stacked' : '')} style={{ '--pane-ratio': tree.ratio }}>
    {child('a')}
    <div className="gutter-slot"><Divider ratio={tree.ratio} stacked={stacked} save={patch => change({ ...tree, ...patch })}/></div>
    {child('b')}
  </div>;
}

export const evidence = { diff: 'Changes', browser: 'Live' };
export const evidencePanel = panel => ['files', 'checks'].includes(panel) ? 'diff' : panel;
export const panelNames = { terminal: 'Terminal', ...evidence };
export const panelIcons = { terminal: SquareTerminal, diff: panelLooks.changes.icon, browser: panelLooks.live.icon };

const tabCount = count => count === 1 ? '1 tab' : `${count} tabs`;

export function TabsElsewhere({ count, bringBack, compact }) {
  if (!count) return null;
  const label = `Bring back ${tabCount(count)}`;
  return <Button type="button" className="tabs-elsewhere" variant={compact ? 'ghost' : 'outline'} aria-label={label} title={`${tabCount(count)} in other windows · ${label}`} onClick={bringBack}>
    <Undo2 size={16} aria-hidden="true"/>{compact ? count : label}
  </Button>;
}

export function TabWindowButton({ address, prepare, putBack }) {
  if (putBack) return <IconButton label="Put back in the main window" icon={Undo2} onClick={putBack}/>;
  return <IconButton label="Pop out this tab" icon={PictureInPicture2} href={address} target="_blank" rel="noreferrer" onClick={prepare}/>;
}

export function SessionPane({ session, shell, children, retry, focused, focus, visible, panel, switchTo, drag, expand, add, close, preview, hover, detached, renaming, rename, renamed }) {
  const { state } = useWorkspace();
  const id = !shell && session.runId;
  const run = id && state.runs.find(item => item.id === id);
  const available = { terminal: true, diff: run?.worktree || run?.hasChecks, browser: run?.preview }, wanted = evidencePanel(panel);
  const selected = Object.hasOwn(available, wanted) && available[wanted] ? wanted : 'terminal';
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
      <span className="pane-grip tile-title" {...(expand && drag)}
        title={[title, shell, placeOf([session]), session.activity, expand && 'Drag to move or double-click to expand'].filter(Boolean).join(' · ')}
        onDoubleClick={expand}>{expand && <GripVertical size={14}/>}<i data-activity={session.activity}/><Mark profile={session.profile}/><span>{shell ? session.name : [profileName(session.profile), session.name, session.device?.name].filter(Boolean).join(' · ')}</span></span>
      {renaming && <RenameField label="Terminal name" name={session.name} rename={rename} done={renamed}/>}
      {!shell && !session.disconnected && run && Object.entries(panelNames).map(([key, label]) => {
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
      {add && <button aria-label={shell ? "Add shell" : "New panel"} title={(shell ? "Add shell" : "New panel") + " · Drag to an edge to split"} {...add}><Plus size={17}/></button>}
      {detached ? <IconButton label="Put back in its tab" icon={Undo2} onClick={() => closePopout(session.id)}/> : !session.disconnected && (shell || selected !== 'terminal') && <a href={selected === 'terminal' ? '/sessions?id=' + session.id + '&panel=terminal' : '/chat/' + id + '?panel=' + selected} aria-label="Pop out" title="Pop out" target="_blank" rel="noreferrer"><PictureInPicture2 size={16}/></a>}
      {!detached && <CloseSessions sessions={[session]} name={session.name} close={close}/>}
    </header>
    {session.disconnected ? session.problem ? <div className="desk-empty">
      <SquareTerminal size={26}/><strong>{title}</strong>
      <Problem>{session.problem}</Problem>
      <button onClick={retry}>Try again</button>
    </div> : <SkeletonLines className="pane-loading" label="Continuing where you left off" lines={8}/> : visible && (selected === 'terminal' ? <Screen key={session.id} session={session}/> :
      children(selected === wanted ? panel : selected))}
    {preview?.target === session.id && <div className="session-drops">
      <div data-area={preview.edge || 'whole'}><span>{preview.label}</span></div>
    </div>}
  </section>;
}
