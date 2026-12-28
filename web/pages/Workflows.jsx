import { useState } from 'react';
import { CirclePlay, Plus } from 'lucide-react';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { Pager, SearchInput, usePage } from '@/components/ListControls';
import { WorkflowEditor } from '@/components/WorkflowEditor';
import { PlacedWorkflows, useWorkflowPlaces } from '@/components/devices/PlacedWorkflows';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { RecentChecks } from '@/components/workflows/Checks';
import { FlowRows, Section } from '@/components/workflows/Flows';
import { RepeatConfirm, RepeatRow, repeatAsks, repeatMatches, useRepeats } from '@/components/workflows/Repeats';
import { WorkflowStart } from '@/components/workflows/WorkflowStart';
import { flowMatches, inSection } from '@/lib/flows.mjs';
import { useFlows } from '@/lib/use-flows';
import { Link, useWorkspace } from '@/lib/workspace';
import { workflowKey } from '../../src/workflow-definition.mjs';

const labels = { needs: 'Needs you', now: 'Now', next: 'Next', done: 'Done', repeats: 'Repeats' };

function Filters({ counts, filter, setFilter, query, setQuery }) {
  const used = Object.keys(labels).filter(id => counts[id] || filter === id);
  if (used.length < 2 && !query && !filter) return null;
  return <div className="flow-filters" role="group" aria-label="Show">
    <Button type="button" size="sm" variant={filter ? 'outline' : 'secondary'} aria-pressed={!filter} onClick={() => setFilter(null)}>All</Button>
    {used.map(id => <Button key={id} type="button" size="sm" variant={filter === id ? 'secondary' : 'outline'} data-bad={id === 'needs' || undefined} aria-pressed={filter === id} onClick={() => setFilter(filter === id ? null : id)}>{labels[id]} {counts[id]}</Button>)}
    <SearchInput value={query} onChange={setQuery} label="Search workflows" placeholder="Find a workflow…"/>
  </div>;
}

function CheckAll({ repeats }) {
  const { state } = useWorkspace(), { workflows = [] } = state, on = workflows.filter(w => !w.paused);
  return <Button type="button" variant="ghost" size="sm" disabled={repeats.busy || !on.length || state.paused} onClick={() => on.some(w => w.mode === 'active') ? repeats.ask(null, 'Check all now') : repeats.scan({})}><CirclePlay aria-hidden="true"/>Check all now</Button>;
}

function Webhooks({ scope }) {
  const { webhooks = {} } = useWorkspace().state;
  return <details className="workflow-help"><summary>Connections and signed webhooks</summary>
    <p><Link href="/setup/integrations">Manage connections</Link> · Signed notifications request a fresh check after a two-second burst window. No subscription is installed.</p>
    <p>PR receiver · {webhooks.reviews ? 'Configured' : 'Off'} · /hooks/reviews</p>
    <p>Ticket receiver · {webhooks.tickets ? 'Configured' : 'Off'} · /hooks/tickets · Workspace ID {scope?.id ?? 'all'}</p>
  </details>;
}

const inScope = scope => w => !scope || w.workspaceId === scope.id || (!w.workspaceId && scope.projectIds.includes(w.projectId));

function Standing({ repeats }) {
  const { state } = useWorkspace();
  return <>
    {state.paused && <p role="status">All workflows are paused. Resume workflows from Home when ready.</p>}
    <Problem>{repeats.error}</Problem>
    {repeats.pending && <RepeatConfirm repeats={repeats}/>}
  </>;
}

function More({ workspace: { groups, scope } }) {
  return <><RecentChecks groups={groups} scope={scope}/><Webhooks scope={scope}/></>;
}

const Nothing = ({ text, back, onBack }) => <p className="flow-none" role="status">{text}{back && <Button type="button" variant="outline" size="sm" onClick={onBack}>{back}</Button>}</p>;

function NothingRepeats({ workspace: { scope, choose }, elsewhere }) {
  if (elsewhere) return <Nothing text={`Nothing repeats in ${scope.name}.`} back="Show all projects" onBack={() => choose('')}/>;
  return <Nothing text="Nothing repeats yet."/>;
}

function FirstRun({ workspace, repeats, done, onSetUp }) {
  return <div className="workflow-first">
    <Standing repeats={repeats}/>
    <WorkflowStart workspace={workspace} onSetUp={onSetUp}/>
    {done.length > 0 && <Section id="done" label={labels.done} count={done.length}><FlowRows flows={done}/></Section>}
    <footer><More workspace={workspace}/></footer>
  </div>;
}

function WorkflowLists({ workspace, repeats, flows: every, places, edit, view: { filter, setFilter, query, setQuery } }) {
  const { scope, groups } = workspace, { state } = useWorkspace(), key = [filter, query, scope?.id].join(), all = state.workflows ?? [];
  const saved = all.filter(inScope(scope)), found = saved.filter(w => !query || repeatMatches(w, query, state, groups)), asking = found.filter(w => repeatAsks(w, state)), quiet = filter === 'repeats' ? found : found.filter(w => !asking.includes(w));
  const flows = every.filter(flow => !query || flowMatches(flow, query)), of = id => inSection(flows, id), away = places.list.filter(item => !item.here).length, paged = usePage(quiet, 10, key);
  const counts = { needs: of('needs').length + asking.length, now: of('now').length, next: of('next').length, done: of('done').length, repeats: found.length + away };
  const shows = id => filter ? filter === id : counts[id] > 0 && (id !== 'done' || Boolean(query)), repeating = filter === 'repeats' || !filter && (!query || counts.repeats > 0);
  const hidden = !saved.length && all.length > 0, unmatched = (filter ? filter !== 'repeats' || Boolean(query && saved.length) : Boolean(query)) && !(filter ? counts[filter] : Object.values(counts).some(Boolean));
  const row = w => <RepeatRow key={workflowKey(w)} w={w} groups={groups} repeats={repeats} onEdit={() => edit({ previous: w })}/>;
  return <div className="desk-body">
    <header className="desk-title"><h1>Workflows</h1><button className="desk-primary" onClick={() => edit({})}><Plus size={18}/>New workflow</button></header>
    <Filters counts={counts} filter={filter} setFilter={setFilter} query={query} setQuery={setQuery}/>
    <Standing repeats={repeats}/>
    {['needs', 'now', 'next', 'done'].filter(id => shows(id) && counts[id]).map(id => <Section key={id} id={id} label={labels[id]} count={counts[id]}>
      {of(id).length > 0 && <FlowRows flows={of(id)} resetKey={key}/>}{id === 'needs' && asking.length > 0 && <ul className="flows">{asking.map(row)}</ul>}</Section>)}
    {repeating && <Section id="repeats" label={labels.repeats} count={counts.repeats || ''} tools={<div className="repeat-tools">{groups.length > 0 && <WorkspacePicker workspace={workspace}/>}{!scope && <CheckAll repeats={repeats}/>}</div>}>
      <ul className="flows">{paged.items.map(row)}</ul><Pager paged={paged}/>
      <PlacedWorkflows onEdit={record => edit({ previous: record.policy, record })}/>
      {places.looking && !away ? <SkeletonRows label="Reading your workflows" rows={2} icons/> : (hidden || !saved.length && !away) && <NothingRepeats workspace={workspace} elsewhere={hidden}/>}
    </Section>}
    {unmatched && <Nothing text={query ? 'No matching workflows.' : 'Nothing here now.'} back="Show all" onBack={() => { setFilter(null); setQuery(''); }}/>}
    <More workspace={workspace}/>
  </div>;
}

export function Workflows() {
  const workspace = useDesktopWorkspace(), { state } = useWorkspace(), places = useWorkflowPlaces(), repeats = useRepeats(), flows = useFlows();
  const [editor, edit] = useState(null), [filter, setFilter] = useState(null), [query, setQuery] = useState('');
  const done = inSection(flows, 'done'), first = !places.looking && !state.workflows?.length && !places.list.some(item => !item.here) && done.length === flows.length;
  const saved = policy => {
    edit(null); setQuery('');
    if (workspace.scope && policy.workspaceId !== workspace.scope.id) workspace.choose(policy.workspaceId === 'all' ? '' : policy.workspaceId);
  };
  return <main className="desk workflows" aria-label="Workflows">
    {first ? <FirstRun workspace={workspace} repeats={repeats} done={done} onSetUp={() => edit({})}/>
      : <WorkflowLists workspace={workspace} repeats={repeats} flows={flows} places={places} edit={edit} view={{ filter, setFilter, query, setQuery }}/>}
    {editor && <WorkflowEditor workspace={workspace} initial={editor} close={() => edit(null)} saved={saved}/>}
  </main>;
}
