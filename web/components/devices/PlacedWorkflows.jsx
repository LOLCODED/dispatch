import { useState } from 'react';
import { Ellipsis, Laptop, Pause, Pencil, Play, Server, Trash2, Workflow } from 'lucide-react';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { refresh, useDevices } from '@/lib/devices';
import { byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import { timing, workflowAction, workflowTitle } from '../../../src/workflow-definition.mjs';
import './devices.css';

const onServer = 'server', titleOf = ({ policy }) => workflowTitle(policy);
const sorts = [{ value: 'default', label: 'Saved order' }, { value: 'name', label: 'Name', compare: byText(titleOf) }];

// Where each workflow of a stored profile runs. It is always exactly one place.
export function useWorkflowPlaces() {
  const { shared, usable } = useDevices(), server = usable.find(item => item.origin === shared.origin) ?? null;
  const list = shared.workflows ?? [], change = (id, body) => api(`/api/shared/workflows${id ? `/${id}` : ''}`, body);
  return { list, looking: shared.state === 'connected' && !shared.synced, change, here: shared.device, server: server && { id: onServer, name: server.name, staysOn: server.staysOn } };
}

function Confirm({ item, action, onClose, onDone }) {
  const { change } = useWorkflowPlaces(), { busy, error, perform } = useAction(), remove = action === 'delete';
  const go = () => perform(async () => { await change(item.id, remove ? { remove: true } : { paused: false }); refresh(); onDone(); });
  return <Modal title={`${remove ? 'Delete' : 'Resume'} “${titleOf(item)}”?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={remove ? 'destructive' : 'default'} disabled={busy} onClick={go}>{remove ? 'Delete' : 'Resume'}</Button></>}>
    <p>{remove ? `It stops running on ${item.place}. Work it already started continues.` : `It runs on ${item.place}: ${timing(item.policy)}. ${workflowAction(item.policy)}`}</p><Problem>{error}</Problem>
  </Modal>;
}

function Row({ item, onEdit, onAsk }) {
  const { change } = useWorkflowPlaces(), { busy, error, perform } = useAction(), { policy } = item, Icon = item.runsOn === onServer ? Server : Laptop;
  return <li className="device-row"><Workflow aria-hidden="true"/><span><strong>{titleOf(item)}</strong><small>{item.scope} · {timing(policy)}{item.zone && ` (${item.zone})`} · {policy.paused ? 'Paused' : policy.mode === 'active' ? 'Active' : 'Observing'}</small>
      <small className="workflow-place"><Icon aria-hidden="true"/>Runs on {item.place}</small><Problem>{item.problem || error}</Problem></span>
    <Button variant="ghost" size="icon-sm" disabled={busy} title={policy.paused ? 'Resume' : 'Pause'} aria-label={`${policy.paused ? 'Resume' : 'Pause'} ${titleOf(item)}`} onClick={() => policy.paused ? onAsk('resume') : perform(async () => { await change(item.id, { paused: true }); refresh(); })}>{policy.paused ? <Play aria-hidden="true"/> : <Pause aria-hidden="true"/>}</Button>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Options for ${titleOf(item)}`} title="Options"><Ellipsis aria-hidden="true"/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end"><DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true"/>Edit or move</DropdownMenuItem><DropdownMenuItem onSelect={() => onAsk('delete')}><Trash2 aria-hidden="true"/>Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu></li>;
}

export function PlacedWorkflows({ onEdit }) {
  const { list } = useWorkflowPlaces(), elsewhere = list.filter(item => !item.here), controls = useListControls(sorts), [asking, ask] = useState(null);
  const rows = filterSort(elsewhere, { query: controls.query, compare: controls.compare, matches: (item, query) => textMatches([titleOf(item), item.scope, item.place], query) }), page = usePage(rows, 8, controls.query + controls.sort);
  if (!elsewhere.length) return null;
  return <section className="panel" aria-label="Workflows on your other devices"><h2>Runs on your other devices</h2>
    {elsewhere.length > 5 && <ListControls controls={controls} sorts={sorts} searchLabel="Search these workflows"/>}
    <ul className="device-list">{page.items.map(item => <Row key={item.id} item={item} onEdit={() => onEdit(item)} onAsk={action => ask({ item, action })}/>)}</ul><Pager paged={page}/>
    {asking && <Confirm {...asking} onClose={() => ask(null)} onDone={() => ask(null)}/>}
  </section>;
}
