import { useState } from 'react';
import { Bell, CirclePlay, Ellipsis, GitPullRequest, History, Inbox, Newspaper, Pause, Pencil, Play, Plus, Search, Trash2, Workflow } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { connections, saveWorkflows } from '@/components/WorkflowEditor';
import { HistoryList, checkDate } from '@/components/workflows/Checks';
import { useWorkflowPlaces } from '@/components/devices/PlacedWorkflows';
import { ProviderText } from '@/components/ProviderIcon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Modal } from '@/components/ui/modal';
import { textMatches } from '@/lib/list-view.mjs';
import { useAction } from '@/lib/use-action';
import { api, Link, useWorkspace } from '@/lib/workspace';
import { modelLabel } from '../../../src/execution.mjs';
import { needsAttention, nextRun, timing, workflowAction, workflowKey, workflowSources, workflowState, workflowTitle } from '../../../src/workflow-definition.mjs';

const newsFound = 2;
const icons = { tickets: Inbox, reviews: GitPullRequest, alerts: Bell, briefing: Newspaper, check: Search };
export const repeatTitle = workflowTitle;
const nextText = next => new Date(next.replace(' ', 'T')).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function checkOf(w, state) {
  const result = state.workflowChecks?.[workflowKey(w)], task = result?.run && state.runs.find(run => run.id === result.run);
  return { result, task, news: result?.attention === newsFound, attention: result?.attention === 1 || needsAttention(task) };
}
export const repeatAsks = (w, state) => !w.paused && !state.paused && checkOf(w, state).attention;
const scopeName = (w, state, groups) => w.workspaceId === 'all' ? 'Global' : groups.find(group => group.id === w.workspaceId)?.name ?? state.projects.find(project => project.id === w.projectId)?.name ?? 'Unavailable workspace';
export const repeatMatches = (w, query, state, groups) => textMatches([repeatTitle(w), scopeName(w, state, groups), timing(w), w.mode, w.paused && 'paused'], query.trim().toLowerCase());

export function useRepeats() {
  const { workflows = [] } = useWorkspace().state, { busy, error, setError, perform } = useAction(), [pending, confirm] = useState(null);
  const run = work => { confirm(null); return perform(async () => { await work(); window.dispatchEvent(new Event('dispatch-refresh')); }); };
  const change = (row, next) => run(() => saveWorkflows(workflows, workflows.flatMap(w => w !== row ? [w] : next ? [next] : [])));
  const scan = w => run(() => api('/api/director/scan', w));
  const ask = (row, action) => { confirm({ row, action }); setError(''); };
  function proceed() {
    const { row, action } = pending, current = row && workflows.find(w => workflowKey(w) === workflowKey(row));
    if (row && JSON.stringify(current) !== JSON.stringify(row)) { confirm(null); return setError('Workflow changed. Review it before continuing.'); }
    if (action === 'Delete') return change(current, null);
    return action === 'Resume' ? change(current, { ...current, paused: false }) : scan(current ?? {});
  }
  return { busy, error, pending, change, scan, ask, proceed, cancel: () => confirm(null) };
}

function RepeatTools({ w, paused, repeats: { busy, ask, scan, change }, onEdit, onHistory }) {
  const { state } = useWorkspace(), name = repeatTitle(w);
  return <div className="desk-tools">
    {!paused && <IconButton size="icon-sm" label={`Check ${workflowSources[w.source].label} now`} icon={CirclePlay} disabled={busy} onClick={() => w.mode === 'active' ? ask(w, 'Check now') : scan(w)}/>}
    <IconButton size="icon-sm" label={`${w.paused ? 'Resume' : 'Pause'} ${name}`} icon={w.paused ? Play : Pause} disabled={busy || (state.paused && w.paused)} onClick={() => w.paused ? ask(w, 'Resume') : change(w, { ...w, paused: true })}/>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Options for ${name}`} title="Workflow options" disabled={busy}><Ellipsis size={18}/></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {w.workspaceId && <DropdownMenuItem onSelect={onEdit}><Pencil size={15}/>Edit workflow</DropdownMenuItem>}
        <DropdownMenuItem onSelect={onHistory}><History size={15}/>Execution history</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => ask(w, 'Delete')}><Trash2 size={15}/>Delete workflow</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
}

export function RepeatRow({ w, groups, repeats, onEdit }) {
  const { state } = useWorkspace(), places = useWorkflowPlaces(), [open, setOpen] = useState(false), Icon = w.remind ? Bell : icons[w.source] ?? Workflow;
  const { result, task, news, attention } = checkOf(w, state), paused = w.paused || state.paused, status = workflowState({ ...w, paused }), next = paused ? null : nextRun(w);
  const connection = connections(state, w.source, groups.find(group => group.id === w.workspaceId)).find(c => c.connector === w.connector && (c.connectionId === w.connectionId || c.projects?.includes(w.connectionId)));
  return <li className="workflow-entry">
    <div className="workflow-row"><Icon size={19}/>
      <Button type="button" variant="ghost" className="workflow-description" aria-expanded={open} onClick={() => setOpen(!open)}><strong>{repeatTitle(w)}</strong>
        <small>{scopeName(w, state, groups)} · {timing(w)}{w.execution && <> · <ProviderText provider={w.execution.provider} name={modelLabel(w.execution)}/></>}{connection && ` · ${connection.label}`}{places.server && ' · Runs on this computer'}</small></Button>
      <div className="workflow-state"><span data-status={status}>{status}{status === 'Paused' && w.mode === 'active' && ' · Active mode'}</span><small>{next ? `Next ${nextText(next)}` : result ? `Last check ${checkDate(result.at)}` : 'No recorded checks'}</small></div>
      <RepeatTools w={w} paused={paused} repeats={repeats} onEdit={onEdit} onHistory={() => setOpen(!open)}/>
    </div>
    {result && <p className="workflow-result" data-attention={attention} data-news={news || undefined}>{attention && !/^Needs attention/.test(result.message) ? 'Needs attention · ' : ''}{task ? <Link href={`/chat/${task.id}`}>{result.message}{!result.told && ` · ${state.labels[task.status] ?? task.status}`}</Link> : result.message}{next && ` · ${checkDate(result.at)}`}</p>}
    {open && <div className="workflow-detail"><p>{workflowAction(w)} {w.title && w.prompt} {w.success}</p>{w.command && <pre>{w.command}</pre>}<HistoryList owner={workflowKey(w)} last={result?.id}/></div>}
  </li>;
}

export function RepeatStart({ scope, onEdit }) {
  const { state } = useWorkspace();
  return <section className="workflow-start"><h2>Start with a routine</h2><p>Choose an example or describe a workflow on Home.</p>
    {Object.entries(workflowSources).map(([source, spec]) => {
      const Icon = icons[source], options = connections(state, source, scope);
      return <Button type="button" variant="ghost" key={source} onClick={() => onEdit({ source })}><Icon size={19}/><span>{spec.label}<small>{options.length === 1 && `${options[0].label} · `}{source === 'check' ? spec.active : spec.observe}</small></span><Plus size={17}/></Button>;
    })}
  </section>;
}

export function RepeatConfirm({ repeats: { pending: { row, action }, proceed, cancel } }) {
  return <Modal title={`${action}${row ? ` · ${repeatTitle(row)}` : ''}?`} onClose={cancel} footer={<><Button variant="ghost" onClick={cancel}>Cancel</Button><Button variant={action === 'Delete' ? 'destructive' : 'default'} onClick={proceed}>{action}</Button></>}>
    <p>{action === 'Delete' ? 'Remove this definition. Existing work will continue.' : row ? `${timing(row)} · ${workflowAction(row)}` : 'This includes active workflows across all workspaces. Agents may start.'}</p>
  </Modal>;
}
