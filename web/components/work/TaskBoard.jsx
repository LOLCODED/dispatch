import { Problem } from '@/components/ui/notice';
import { useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, CornerUpLeft, GitMerge, GitPullRequest, Pencil } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { DecisionGroup } from '@/components/work/DecisionGroup';
import { FolderBar } from '@/components/work/FolderBar';
import { LandingMark } from '@/components/work/LandingMark';
import { entryLabel, StateDot, stateLabels } from '@/components/work/StateDot';
import { LandDialog } from '@/components/LandDialog';
import { PullRequestDialog } from '@/components/PullRequestDialog';
import { AttachmentDialog } from '@/components/work/AttachmentDialog';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { activityAt, boardView, editTarget, resolvesConflicts } from '@/lib/board.mjs';
import { ascending, byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { boardScopeKey, useBoardAction } from '@/lib/board-actions';
import { relativeTime } from '@/lib/status.mjs';
import { useNow } from '@/lib/run-hooks';
import { api, duration, Link, preference, savePreference, useWorkspace } from '@/lib/workspace';

function RowTime({ at, label, children }) {
  if (!at) return null;
  return <time className="board-row-time" dateTime={at} title={`${label} ${new Date(at).toLocaleString()}`}>{children ?? relativeTime(at)}</time>;
}

function RunningTime({ since }) {
  const now = useNow(true);
  return <RowTime at={since} label="Running since">{duration(Math.max(0, now - Date.parse(since)))}</RowTime>;
}

function EntryTime({ entry }) {
  const { state, latest } = entry;
  if (state === 'reviewing' && entry.landing) return <RunningTime since={entry.landing.startedAt ?? entry.landing.createdAt}/>;
  if (state === 'active') return <RunningTime since={entry.startedAt ?? latest.startedAt ?? latest.createdAt}/>;
  if (state === 'queued' || state === 'todo') return <RowTime at={latest?.createdAt ?? entry.createdAt} label="Sent"/>;
  return <RowTime at={latest?.finishedAt} label="Last reply"/>;
}

function SavedImages({ entry }) {
  const [preview, setPreview] = useState(null);
  if (entry.latest || !entry.images) return null;
  const url = number => `/api/tasks/${entry.key}/images/${number}`;
  return <>
    <ul className="board-row-images" aria-label="Saved images">{Array.from({ length: entry.images }, (_, index) => <li key={index}>
      <button type="button" aria-label={`Preview image ${index + 1}`} onClick={() => setPreview(index + 1)}><img src={url(index + 1)} alt="" loading="lazy"/></button>
    </li>)}{entry.images > 1 && <li className="board-row-images-more" aria-hidden="true">+{entry.images - 1}</li>}</ul>
    {preview && <AttachmentDialog title={`Image ${preview}`} onClose={() => setPreview(null)}><img src={url(preview)} alt={`Saved image ${preview}`}/></AttachmentDialog>}
  </>;
}

function TaskRow({ entry, folders, onEdit, selection, start, starting }) {
  const { busy, error, send } = useBoardAction(), edit = editTarget(entry);
  return <li className="board-row" data-run={entry.latest?.id}>
    {selection && <IconButton label={`Select ${entry.title} ${entry.latest.landable ? 'to land' : 'for a pull request'}`} icon={Check} size="icon-xs" className="board-row-select" aria-pressed={selection.checked} onClick={() => selection.onChange(!selection.checked)}/>}
    <StateDot entry={entry} folders={folders} busy={busy} onAction={send}/>
    <LandingMark entry={entry}/>
    {entry.latest ? <Link href={`/runs/${entry.latest.id}`} className="board-title">{entry.title}{entry.latest.excerpt && <small className="task-excerpt">{entry.latest.excerpt}</small>}</Link> : <span className="board-title">{entry.title}</span>}
    <SavedImages entry={entry}/>
    {resolvesConflicts(entry.latest) && <span className="board-row-phase">{entryLabel(entry)}</span>}
    {!entry.latest && entry.sourceRunId && <IconButton label="Open the run this task came from" icon={CornerUpLeft} href={`/runs/${entry.sourceRunId}`}/>}
    {edit && <IconButton label="Edit" icon={Pencil} size="icon-xs" className="board-row-edit" disabled={busy} onClick={() => onEdit(edit)}/>}
    <EntryTime entry={entry}/>
    {start && <Button type="button" variant="outline" size="xs" disabled={busy || starting}
      aria-label={`${entry.kind === 'answer' ? 'Review' : 'Start'} ${entry.title}`}
      onClick={() => start([entry])}>{entry.kind === 'answer' ? 'Review' : 'Start'}<ArrowUpRight/></Button>}
    <Problem>{error}</Problem>
  </li>;
}

const selectable = run => Boolean(run?.landable || run?.publishable);

function useSelection(entries) {
  const [chosen, setChosen] = useState([]);
  const runs = entries.map(entry => entry.latest).filter(run => selectable(run) && chosen.includes(run.id));
  const landable = runs.length > 0 && runs.every(run => run.landable && run.projectId === runs[0].projectId), publishable = runs.length > 0 && runs.every(run => run.publishable);
  const selection = ({ latest }) => selectable(latest) ? { checked: chosen.includes(latest.id), onChange: on => setChosen(current => on ? [...current, latest.id] : current.filter(id => id !== latest.id)) } : null;
  return { runs, landable, publishable, selection, clear: () => setChosen([]) };
}

function SelectionActions({ runs, landable, publishable, onAction }) {
  return <>
    {landable && <IconButton label={`Land ${runs.length} selected`} icon={GitMerge} className="board-land" onClick={() => onAction('land')}/>}
    {publishable && <IconButton label={`Open ${runs.length === 1 ? 'a pull request' : `${runs.length} pull requests`}`} icon={GitPullRequest} className="board-land" onClick={() => onAction('pull-request')}/>}
  </>;
}

const groupPageSize = 10;
const taskSorts = [
  { value: 'recent', label: 'Latest activity' },
  { value: 'oldest', label: 'Oldest first', compare: ascending(activityAt) },
  { value: 'name', label: 'Name', compare: byText(entry => entry.title) },
];
const entryMatches = (entry, query) => textMatches([entry.title, entry.request, entry.latest?.excerpt, entry.latest?.project?.name], query);

function Group({ state, entries, folders, onEdit, resetKey }) {
  const { state: workspace } = useWorkspace();
  const [starting, setStarting] = useState(false), [failures, setFailures] = useState([]);
  const todo = workspace.desktop && state === 'todo';
  async function start(rows) {
    if (starting) return;
    setStarting(true);
    const errors = [];
    // Freeze only the rows seen on this page. The server owns concurrency and deduplication.
    for (const entry of rows) {
      try { await api('/api/tasks/' + entry.key + '/start', { review: entry.kind === 'answer' }); }
      catch (error) { errors.push(entry.title + ' — ' + error.message); }
    }
    setFailures(errors);
    setStarting(false);
    window.dispatchEvent(new Event('dispatch-refresh'));
  }
  const { runs, landable, publishable, selection, clear } = useSelection(entries), [dialog, setDialog] = useState(null), review = state === 'review';
  const close = () => { setDialog(null); clear(); };
  const paged = usePage(entries, groupPageSize, resetKey);
  const reviews = todo ? paged.items.filter(entry => entry.kind === 'answer') : [];
  if (!entries.length) return null;
  return <section className="board-group" aria-labelledby={`group-${state}`}>
    <div className="board-group-head">
      <h2 id={`group-${state}`}><span className={`board-dot state-${state}`} aria-hidden="true"/>{stateLabels[state]}{review && <SelectionActions runs={runs} landable={landable} publishable={publishable} onAction={setDialog}/>}</h2>
      {reviews.length > 1 && <Button type="button" size="xs" disabled={starting} onClick={() => start(reviews)}>
        {starting ? 'Sending…' : `Review ${reviews.length} on this page`}
      </Button>}
      <Pager paged={paged} label={`${stateLabels[state]} pages`}/>
    </div>
    {failures.map((failure, i) => <p key={i} className="error" role="alert">{failure}</p>)}
    <ul>{paged.items.map(entry => <TaskRow key={entry.key} entry={entry} folders={folders} onEdit={onEdit} selection={review ? selection(entry) : null} start={todo ? start : null} starting={starting}/>)}</ul>
    {dialog === 'land' && <LandDialog runs={runs} onClose={close}/>}
    {dialog === 'pull-request' && <PullRequestDialog runs={runs} onClose={close}/>}
  </section>;
}

function Collapsed({ state, entries, folders, onEdit, resetKey }) {
  const [open, setOpen] = useState(false), paged = usePage(entries, groupPageSize, resetKey);
  if (!entries.length) return null;
  return <section className={`board-collapsed board-${state}`}>
    <div className="board-group-head">
      <button type="button" className="collapsed-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{entries.length} {state}<ChevronDown size={12} aria-hidden="true"/></button>
      {open && <Pager paged={paged} label={`${stateLabels[state]} pages`}/>}
    </div>
    {open && <ul>{paged.items.map(entry => <TaskRow key={entry.key} entry={entry} folders={folders} onEdit={onEdit}/>)}</ul>}
  </section>;
}

function useScope(folders) {
  const [scope, setScope] = useState(() => preference(boardScopeKey) || null);
  const choose = id => { setScope(id); savePreference(boardScopeKey, id ?? ''); };
  return [folders.some(folder => folder.id === scope) ? scope : null, choose];
}

export function TaskBoard({ runs, tasks, board, onEdit, filter = '', focus, attention }) {
  const folders = board?.folders ?? [], [scope, setScope] = useScope(folders), controls = useListControls(taskSorts);
  const [target, select] = useState(focus);
  const folder = target || attention ? null : scope;
  const view = Object.fromEntries(Object.entries(boardView({ runs, tasks, board, folderId: folder })).map(([group, entries]) => {
    const visible = entries.filter(entry => (!target || target === entry.key) && (!attention || attention.has(entry.key)));
    return [group, filter && group !== filter ? [] : filterSort(visible, { query: controls.query, matches: entryMatches, compare: controls.compare })];
  }));
  const resetKey = `${scope}|${controls.query}|${controls.sort}`, empty = !runs.length && !tasks.length;
  if (empty) return <div className="empty"><ArrowUpRight aria-hidden="true"/><p>No work yet. Start a request from Home.</p></div>;
  return <div className="task-board" role="region" aria-label="Tasks">
    <div className="board-toolbar">{target ? <button type="button" onClick={() => select(null)}>Show all tasks</button> :
      !attention && <FolderBar folders={folders} scope={folder} onScope={setScope}/>}<ListControls controls={controls} sorts={taskSorts} searchLabel="Search tasks" placeholder="Search tasks…"/></div>
    {(controls.query.trim() || filter || target || attention) && !Object.values(view).some(entries => entries.length) && <p className="muted">Nothing matches the search.</p>}
    {(!filter || filter === 'decision') && <DecisionGroup entries={view.decision} folders={folders} reviewing={view.review.length > 0}/>}
    {['active', 'reviewing', 'queued', 'review', 'awaiting', 'todo'].map(state => <Group key={state} state={state} entries={view[state]} folders={folders} onEdit={onEdit} resetKey={resetKey}/>)}
    <Collapsed state="completed" entries={view.completed} folders={folders} onEdit={onEdit} resetKey={resetKey}/>
    <Collapsed state="archived" entries={view.archived} folders={folders} resetKey={resetKey}/>
  </div>;
}
