import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { LandDialog } from '@/components/LandDialog';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { PullRequestDialog } from '@/components/PullRequestDialog';
import { EditComposer } from '@/components/work/EditComposer';
import { FolderBar } from '@/components/work/FolderBar';
import { SelectionActions, useScope, useSelection } from '@/components/work/TaskBoard';
import { groupLooks } from '@/components/work/WorkCounts';
import { WorkRow } from '@/components/work/WorkRow';
import { useWorkItems } from '@/lib/work-items';
import { ascending, byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { countWork, inWorkOrder, workGroups } from '@/lib/work-list.mjs';
import { api, Link } from '@/lib/workspace';
import './work-list.css';

const pageSize = 20;
const sorts = [
  { value: 'recent', label: 'Latest activity' },
  { value: 'oldest', label: 'Oldest first', compare: ascending(item => item.at) },
  { value: 'name', label: 'Name', compare: byText(item => item.title) },
];
const matches = ({ title, project, device, entry }, query) => textMatches([title, project, device, entry?.request, entry?.latest?.excerpt], query);

function Tabs({ counts, group, onChange }) {
  const all = workGroups.reduce((sum, name) => sum + counts[name], 0);
  return <div className="work-tabs" role="group" aria-label="Show">
    {['all', ...workGroups, ...(counts.archived ? ['archived'] : [])].map(name => {
      const { label, icon: Icon } = groupLooks[name];
      return <Button key={name} type="button" size="sm" variant={name === group ? 'default' : 'outline'} data-group={name} aria-pressed={name === group} onClick={() => onChange(name)}>
        <Icon aria-hidden="true"/>{label}<span className="work-count">{name === 'all' ? all : counts[name]}</span></Button>;
    })}
  </div>;
}

function useReviews(items) {
  const [sending, setSending] = useState(false), [failures, setFailures] = useState([]);
  const reviews = items.filter(item => item.entry?.state === 'todo' && item.entry.kind === 'answer');
  // Only the rows seen on this page. The server owns concurrency and deduplication.
  const start = async () => {
    setSending(true);
    const errors = [];
    for (const { key, title } of reviews) try { await api(`/api/tasks/${key}/start`, { review: true }); } catch (error) { errors.push(`${title} — ${error.message}`); }
    setFailures(errors); setSending(false);
    window.dispatchEvent(new Event('dispatch-refresh'));
  };
  return { reviews, sending, failures, start };
}

export function WorkList({ state, scope, asked, taskRef }) {
  const params = new URLSearchParams(location.search), folders = state.board?.folders ?? [], [folder, setFolder] = useScope(folders);
  const [group, choose] = useState(asked in groupLooks ? asked : 'all'), [only, focus] = useState(params.get('task')), [editing, edit] = useState(null), [dialog, open] = useState(null);
  const controls = useListControls(sorts), { items, away } = useWorkItems({ state, scope, folderId: only ? null : folder });
  const shown = items.filter(item => only ? item.key === only : group === 'all' ? item.group !== 'archived' : item.group === group);
  const listed = filterSort(inWorkOrder(shown), { query: controls.query, matches, compare: controls.compare }), paged = usePage(listed, pageSize, `${folder}|${group}|${controls.query}|${controls.sort}`);
  const chosen = useSelection(items.map(item => item.entry).filter(Boolean)), batch = useReviews(paged.items), close = () => { open(null); chosen.clear(); };
  return <div className="desk-body work-list">
    <Link href="/" className="back-link"><ArrowLeft size={14} aria-hidden="true"/>Home</Link>
    <h1>Work</h1>
    {editing && <EditComposer key={editing.id} target={editing} taskRef={taskRef} onDone={() => edit(null)}/>}
    {only ? <Button type="button" variant="outline" size="sm" onClick={() => focus(null)}>Show all work</Button> : <Tabs counts={countWork(items)} group={group} onChange={choose}/>}
    <div className="board-toolbar">{!only && <FolderBar folders={folders} scope={folder} onScope={setFolder}/>}
      <ListControls controls={controls} sorts={sorts} searchLabel="Search work" placeholder="Search work…"/>
      <SelectionActions {...chosen} onAction={open}/>
      {batch.reviews.length > 1 && <Button type="button" size="sm" disabled={batch.sending} onClick={batch.start}>{batch.sending ? 'Sending…' : `Review ${batch.reviews.length} on this page`}</Button>}</div>
    {batch.failures.map(failure => <Problem key={failure}>{failure}</Problem>)}
    {away.map(name => <p key={name} className="muted">{name} is not answering, so its saved work is not listed.</p>)}
    {listed.length ? <ul className="work-rows" aria-label="Work">{paged.items.map(item => <WorkRow key={item.key} item={item} folders={folders} selection={item.entry ? chosen.selection(item.entry) : null} onEdit={edit}/>)}</ul>
      : <p className="work-empty">{items.length ? 'Nothing here.' : 'No work yet. Start a request from Home.'}</p>}
    <Pager paged={paged} label="Work pages"/>
    {dialog === 'land' && <LandDialog runs={chosen.runs} onClose={close}/>}
    {dialog === 'pull-request' && <PullRequestDialog runs={chosen.runs} onClose={close}/>}
  </div>;
}
