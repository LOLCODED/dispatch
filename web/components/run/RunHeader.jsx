import { ArrowLeft, CircleStop, FolderGit2, ClipboardCheck, SquareTerminal, ArrowUpRight } from 'lucide-react';
import { IconButton, Tooltip } from '@/components/IconButton';
import { StatusIcon, ToneIcon } from '@/components/StatusIcon';
import { TicketActions } from '@/components/run/TicketActions';
import { entryLabel, showsLanding, stateLabels } from '@/components/work/StateDot';
import { useTaskEntry } from '@/components/run/ChatHandoff';
import { resolvesConflicts } from '@/lib/board.mjs';
import { closingQuestion } from '../../../src/agent-message.mjs';
import { openRemaining } from '../../../src/remaining.mjs';
import { reviewableChange } from '../../../src/run-review.mjs';
import { Link, duration, useWorkspace } from '@/lib/workspace';
import { statusTone } from '@/lib/status.mjs';
import { shortcutLabel, usePreferences } from '@/lib/preferences';

function TileBar({ tiles, available, layout, compact }) {
  const { keybinds } = usePreferences();
  return <div className="tile-switcher" role="group" aria-label="Tiles">{available.map((tile, index) => {
    const { title, icon: Icon, live } = tiles[tile], full = layout.full === tile, shortcut = shortcutLabel(`${keybinds.tileFocus}+${index + 1}`);
    if (tiles[tile].action) return tiles[tile].action(shortcut);
    const pressed = layout.full ? full : compact ? layout.visible[0] === tile : layout.isOpen(tile);
    return <Tooltip key={tile} label={`${title} · ${shortcut}`}><button type="button" aria-label={title} aria-keyshortcuts={shortcut} className={`tile-toggle ${live ? 'is-live' : ''} ${full ? 'is-full' : ''}`} aria-pressed={pressed} onClick={() => compact ? (layout.full || tile === 'walkthrough' ? layout.show(tile) : layout.focus(tile)) : layout.toggle(tile)}><Icon size={14} aria-hidden="true"/>{(['walkthrough', 'activity', 'widget'].includes(tile) || tiles[tile].labelled || tiles[tile].detach) && <span className="walkthrough-tab-label">{title}</span>}</button></Tooltip>;
  })}</div>;
}

function RunState({ run, labels, elapsed }) {
  const entry = useTaskEntry(run.id), own = entry?.latest.id === run.id, completed = own && entry.state === 'completed';
  const landing = own && showsLanding(entry), resolving = own && resolvesConflicts(entry.latest);
  const { state } = useWorkspace();
  const replied = state.desktop && run.kind === 'answer' && run.status === 'ready' && !entry?.latest.reviewOutcome;
  const label = run.supersededBy ? 'Continued in a newer run' : completed ? stateLabels.completed : resolving ? entryLabel(entry) : run.handingOff ? stateLabels.reviewing : openRemaining(run) && (!reviewableChange(run) || closingQuestion(run.summary)) ? labels.blocked : replied ? 'Replied' : labels[run.status] ?? run.status;
  const outcome = own && !completed && entry.latest.reviewOutcome;
  const review = { incomplete: 'Incomplete', findings: 'Findings', unknown: 'Unclassified', clear: 'No findings reported' }[outcome];
  const tone = review && outcome !== 'clear' ? 'attention' : completed ? 'completed' : landing || run.handingOff ? 'active' : statusTone(run);
  return <span className={`run-state tone-${tone}`}>{(review || run.handingOff && !landing) ? <ToneIcon tone={tone} size={13}/> : <StatusIcon run={run} done={completed} landing={landing} size={13}/>}{review || label}{elapsed != null && <span className="run-elapsed">{duration(elapsed)}</span>}</span>;
}

export function RunHeader({ run, labels, elapsed, done, tiles, available, layout, compact, drawer, onDrawer, onCancel }) {
  const { state } = useWorkspace();
  const title = useTaskEntry(run.id)?.item.title ?? run.title;
  const linked = state.sessions?.find(s => s.runId === run.id && !s.chatShell && s.status === 'running');
  return <header className="run-heading">
    <Link href="/" className="back-link" aria-label={state.desktop ? 'Back to Home' : 'All work'}><ArrowLeft size={15} aria-hidden="true"/></Link>
    <Tooltip label={title}><h1 tabIndex={0}>{title}</h1></Tooltip>
    <RunState run={run} labels={labels} elapsed={elapsed}/>
    <div className="run-actions">
      {available.length > 1 && <TileBar tiles={tiles} available={available} layout={layout} compact={compact}/>}
      <IconButton label="Result" icon={ClipboardCheck} className={done ? `result-button tone-${statusTone(run)}` : undefined} aria-pressed={Boolean(drawer)} onClick={() => onDrawer(drawer ? null : 'manual')}/>
      {!done && <IconButton label="Cancel run" icon={CircleStop} onClick={onCancel}/>}
      {state.desktop && linked && <IconButton label="Open in CLI" icon={SquareTerminal}
        href={'/sessions?open=' + linked.id + '&panel=terminal'}/>}
      {state.desktop && done && !run.supersededBy && run.baseSha && run.kind !== 'answer' && !run.worktreeRemovedAt && !run.shadow && !linked &&
        <IconButton label="Open worktree in CLI" icon={FolderGit2} href={'/sessions?worktree=' + run.id}/>}
      {state.desktop && layout.visible.length === 1 && tiles[layout.visible[0]]?.detach &&
        <IconButton label="Detach panel" icon={ArrowUpRight} href={tiles[layout.visible[0]].detach} target="_blank" rel="noopener"/>}
      {!state.desktop && <TicketActions runId={run.id}/>}
    </div>
  </header>;
}
