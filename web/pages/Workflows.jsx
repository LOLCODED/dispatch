import { SkeletonRows } from '@/components/ui/skeleton';
import { Problem } from '@/components/ui/notice';
import { AlertDialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import { Bell, CirclePlay, Ellipsis, GitPullRequest, History, Inbox, Newspaper, Pause, Pencil, Play, Plus, Search, Trash2, Workflow } from 'lucide-react';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/IconButton';
import { connections, WorkflowEditor, saveWorkflows } from '@/components/WorkflowEditor';
import { needsAttention, timing, workflowAction, workflowKey, workflowSources } from '../../src/workflow-definition.mjs';
import { PlacedWorkflows, useWorkflowPlaces } from '@/components/devices/PlacedWorkflows';
import { ParkedChats } from '@/components/ParkedChats';
import { api, Link, useWorkspace } from '@/lib/workspace';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';

const sources = Object.fromEntries(Object.entries(workflowSources).map(([key, value]) => [key, value.label]));
const icons = { tickets: Inbox, reviews: GitPullRequest, alerts: Bell, briefing: Newspaper, check: Search };
const title = w => w.prompt || sources[w.source];
const date = at => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const sorts = [{ value: 'recent', label: 'Latest first' }, { value: 'oldest', label: 'Oldest first', compare: (a, b) => a.at - b.at }];
function RecentChecks({ groups, scope }) {
  const { state } = useWorkspace();
  const controls = useListControls(sorts);
  const activity = (state.activity ?? []).filter(item => !scope || item.project === scope.id || scope.projectIds.includes(item.project));
  const results = filterSort(activity, { query: controls.query, compare: controls.compare,
    matches: (item, q) => textMatches([item.message, sources[item.source]], q) });
  const page = usePage(results, 8, controls.query + controls.sort + scope?.id);
  if (!activity.length) return null;
  return <details className="workflow-help">
    <summary>Recent checks · {activity.length}</summary>
    <div className="desk-tools"><ListControls controls={controls} sorts={sorts} searchLabel="Search checks"/><Pager paged={page}/></div>
    {!results.length && <p>No matching checks.</p>}
    {page.items.map(item => <div key={item.id} className="desk-row">
      <small>{new Date(item.at).toLocaleString()} · {item.project === 'all' ? 'Global' :
        groups.find(g => g.id === item.project)?.name ?? state.projects.find(p => p.id === item.project)?.name ?? 'Earlier workspace'} · {sources[item.source]}</small>
      {item.run ? <Link href={'/runs/' + item.run}>{item.message}</Link> : item.message}
    </div>)}
  </details>;
}

const order = [{ value: 'default', label: 'Saved order' }, { value: 'name', label: 'Name', compare: (a, b) => title(a).localeCompare(title(b)) }];

function HistoryList({ owner, last }) {
  const [rows, set] = useState(null), [error, fail] = useState('');
  const controls = useListControls(sorts);
  useEffect(() => {
    const controller = new AbortController();
    api('/api/director/history?owner=' + encodeURIComponent(owner), undefined, controller.signal)
      .then(set).catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [owner, last]);
  const results = filterSort(rows ?? [], { query: controls.query, compare: controls.compare, matches: (item, q) => textMatches([item.message], q) });
  const page = usePage(results, 6, controls.query + controls.sort);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <SkeletonRows label="Reading the history"/>;
  if (!rows.length) return <p>No checks recorded yet.</p>;
  return <div className="workflow-history">
    <div className="desk-tools"><ListControls controls={controls} sorts={sorts} searchLabel="Search workflow history"/><Pager paged={page}/></div>
    {page.items.map(r => <div className="desk-row" key={r.id}>
      <small>{date(r.at)}</small>{r.run ? <Link href={'/runs/' + r.run}>{r.message}</Link> : r.message}
    </div>)}
    {!results.length && <p>No matching checks.</p>}
  </div>;
}

export function Workflows() {
  const workspace = useDesktopWorkspace(), { scope, groups } = workspace;
  const { state } = useWorkspace(), places = useWorkflowPlaces();
  const { workflows = [], webhooks = {}, workflowChecks = {} } = state;
  const [editor, edit] = useState(null), [busy, wait] = useState(false), [error, fail] = useState('');
  const [pending, confirm] = useState(null), [expanded, expand] = useState('');
  const controls = useListControls(order);
  const list = workflows.filter(w => !scope || w.workspaceId === scope.id || (!w.workspaceId && scope.projectIds.includes(w.projectId)));
  const scopeName = w => w.workspaceId === 'all' ? 'Global' : groups.find(g => g.id === w.workspaceId)?.name ??
    state.projects.find(p => p.id === w.projectId)?.name ?? 'Unavailable workspace';
  const matches = filterSort(list, { query: controls.query, compare: controls.compare,
    matches: (w, q) => textMatches([title(w), scopeName(w), timing(w), w.mode, w.paused && 'paused'], q) });
  const page = usePage(matches, 10, controls.query + controls.sort + scope?.id);
  async function run(fn) {
    wait(true);
    fail('');
    confirm(null);
    try { await fn(); window.dispatchEvent(new Event('dispatch-refresh')); }
    catch (e) { fail(e.message); }
    finally { wait(false); }
  }
  function change(row, next) {
    run(() => saveWorkflows(workflows, workflows.flatMap(w => w !== row ? [w] : next ? [next] : [])));
  }
  function scan(w) {
    run(() => api('/api/director/scan', w));
  }
  function ask(row, action) {
    confirm({ row, action });
    fail('');
  }
  return <main className="desk workflows"><div className="desk-body">
    <header className="desk-title">
      <h1>Workflows</h1>
      <button className="desk-primary" onClick={() => edit({})}><Plus size={18}/>New workflow</button>
    </header>
    <div className="desk-tools workflow-filter">
      {groups.length > 0 && <WorkspacePicker workspace={workspace}/>}
      {list.length > 1 && <ListControls controls={controls} sorts={order} searchLabel="Search workflows" placeholder="Find a workflow…"/>}
      <span className="compose-space"/>
      {!scope && <button disabled={busy || !workflows.some(w => !w.paused) || state.paused}
        onClick={() => workflows.some(w => !w.paused && w.mode === 'active') ? ask(null, 'Check all now') : scan({})}>
        <CirclePlay size={16}/>Check all now
      </button>}
    </div>
    {state.paused && <p role="status">All workflows are paused. Resume workflows from Home when ready.</p>}
    <Problem>{error}</Problem>
    {pending && <ConfirmWorkflow pending={pending} cancel={() => confirm(null)} proceed={() => {
      const { row, action } = pending;
      const current = row && workflows.find(w => workflowKey(w) === workflowKey(row));
      if (row && JSON.stringify(current) !== JSON.stringify(row)) {
        confirm(null);
        return fail('Workflow changed. Review it before continuing.');
      }
      if (action === 'Delete') change(current, null);
      else if (action === 'Resume') change(current, { ...current, paused: false });
      else scan(current ?? {});
    }}/>}
    <ParkedChats/>
    {list.length > 0 && state.parked?.length > 0 && <h2 className="workflow-repeats">Repeats</h2>}
    {!list.length && !places.list.some(item => !item.here) && <section className="workflow-start">
      <h2>Start with a routine</h2>
      <p>Choose an example or describe a workflow on Home.</p>
      {Object.entries(workflowSources).map(([source, spec]) => {
        const Icon = icons[source];
        const options = connections(state, source, scope);
        return <button key={source} onClick={() => edit({ source })}>
          <Icon size={19}/><span>{spec.label}<small>{options.length === 1 && options[0].label + ' · '}{source === 'check' ? spec.active : spec.observe}</small></span>
          <Plus size={17}/>
        </button>;
      })}
    </section>}
    {list.length > 0 && !matches.length && <p>No matching workflows.</p>}
    <div>{page.items.map(w => {
      const key = workflowKey(w), Icon = icons[w.source] ?? Workflow;
      const result = workflowChecks[key];
      const task = result?.run && state.runs.find(r => r.id === result.run);
      const attention = result?.attention || needsAttention(task);
      const paused = w.paused || state.paused;
      const connection = connections(state, w.source, groups.find(g => g.id === w.workspaceId))
        .find(c => c.connector === w.connector && (c.connectionId === w.connectionId || c.projects?.includes(w.connectionId)));
      const status = paused ? 'Paused' : w.mode === 'active' ? 'Active' : 'Observing';
      return <section className="workflow-entry" key={key}>
        <div className="workflow-row">
          <Icon size={19}/>
          <button className="workflow-description" aria-expanded={expanded === key} onClick={() => expand(expanded === key ? '' : key)}>
            <strong>{title(w)}</strong>
            <small>{scopeName(w)} · {timing(w)}{connection && ' · ' + connection.label}{places.server && ' · Runs on this computer'}</small>
          </button>
          <div className="workflow-state">
            <span data-status={status}>{status}{paused && w.mode === 'active' && ' · Active mode'}</span>
            <small>{result ? 'Last check ' + date(result.at) : 'No recorded checks'}</small>
          </div>
          <div className="desk-tools">
            {!paused && <Tooltip label="Check now"><button aria-label={'Check ' + sources[w.source] + ' now'} disabled={busy}
              onClick={() => w.mode === 'active' ? ask(w, 'Check now') : scan(w)}><CirclePlay size={18}/></button></Tooltip>}
            <Tooltip label={w.paused ? 'Resume workflow' : 'Pause workflow'}>
              <button aria-label={(w.paused ? 'Resume ' : 'Pause ') + title(w)} disabled={busy || (state.paused && w.paused)}
                onClick={() => w.paused ? ask(w, 'Resume') : change(w, { ...w, paused: true })}>
                {w.paused ? <Play size={17}/> : <Pause size={17}/>}
              </button>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={'Options for ' + title(w)} title="Workflow options" disabled={busy}><Ellipsis size={18}/></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {w.workspaceId && <DropdownMenuItem onSelect={() => edit({ previous: w })}><Pencil size={15}/>Edit workflow</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => expand(expanded === key ? '' : key)}><History size={15}/>Execution history</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => ask(w, 'Delete')}><Trash2 size={15}/>Delete workflow</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {result && <p className="workflow-result" data-attention={!!attention}>
          {attention ? 'Needs attention · ' : ''}{task ? <Link href={'/runs/' + task.id}>{result.message} · {state.labels[task.status] ?? task.status}</Link> : result.message}
        </p>}
        {expanded === key && <div className="workflow-detail">
          <p>{workflowAction(w)} {w.success}</p>
          <HistoryList owner={key} last={result?.id}/>
        </div>}
      </section>;
    })}</div>
    <Pager paged={page}/>
    <PlacedWorkflows onEdit={record => edit({ previous: record.policy, record })}/>
    <RecentChecks groups={groups} scope={scope}/>
    <details className="workflow-help">
      <summary>Connections and signed webhooks</summary>
      <p><Link href="/setup/integrations">Manage connections</Link> · Signed notifications request a fresh check after a two-second burst window. No subscription is installed.</p>
      <p>PR receiver · {webhooks.reviews ? 'Configured' : 'Off'} · /hooks/reviews</p>
      <p>Ticket receiver · {webhooks.tickets ? 'Configured' : 'Off'} · /hooks/tickets · Workspace ID {scope?.id ?? 'all'}</p>
    </details>
    {editor && <WorkflowEditor workspace={workspace} initial={editor} close={() => edit(null)} saved={policy => {
      edit(null);
      controls.setQuery('');
      if (scope && policy.workspaceId !== scope.id) workspace.choose(policy.workspaceId === 'all' ? '' : policy.workspaceId);
    }}/>}
  </div></main>;
}

function ConfirmWorkflow({ pending: { row, action }, proceed, cancel }) {
  return <AlertDialog.Root open onOpenChange={open => { if (!open) cancel(); }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="jump-overlay"/>
      <AlertDialog.Content className="desk workflow-editor">
        <AlertDialog.Title>{action}{row ? ' · ' + title(row) : ''}?</AlertDialog.Title>
        <AlertDialog.Description>{action === 'Delete' ? 'Remove this definition. Existing work will continue.' :
          row ? timing(row) + ' · ' + workflowAction(row) : 'This includes active workflows across all workspaces. Agents may start.'}</AlertDialog.Description>
        <footer className="desk-title">
          <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
          <AlertDialog.Action className="desk-primary" onClick={proceed}>{action}</AlertDialog.Action>
        </footer>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}
