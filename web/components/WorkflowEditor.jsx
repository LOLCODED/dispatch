import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { Bell, CalendarClock, Eye, Laptop, Layers, Server, Shield, Workflow, X } from 'lucide-react';
import { Select } from './Select';
import { api, Link, useWorkspace } from '@/lib/workspace';
import { useWorkflowPlaces } from '@/components/devices/PlacedWorkflows';
import { useHere } from '@/lib/devices';
import { ScheduleFields } from '@/components/workflows/ScheduleFields';
import { changeKind, scheduleOf } from '@/lib/schedule-form.mjs';
import { suggestWorkflow, timing, weekdayTimes, workflowAction, workflowKey, workflowSources } from '../../src/workflow-definition.mjs';

export function connections(state, source, scope) {
  const includes = id => !scope || scope.projectIds.includes(id);
  if (source === 'tickets') return (state.ticketSources ?? []).flatMap(c => c.connections
    .filter(item => !scope || item.projects.some(includes))
    .map(item => ({ ...item, connector: c.id, connectionId: item.key })));
  if (source !== 'alerts') return [];
  return (state.sources ?? []).filter(c => !c.tickets).flatMap(c =>
    state.projects.filter(p => c.projects.includes(p.id) && includes(p.id)).map(p => ({
      key: c.id + '/' + p.id, label: c.name + ' · ' + p.name, connector: c.id, connectionId: p.id,
    })));
}

export async function saveWorkflows(previous, value) {
  await api('/api/settings', { key: 'director.workflows', value, previous });
  window.dispatchEvent(new Event('dispatch-refresh'));
}

const runsWhile = ({ name, staysOn }) => `${name} · ${staysOn ? 'always on' : 'only while it is on'}`;

export function WorkflowEditor({ workspace, initial, close, saved }) {
  const { state } = useWorkspace(), here = useHere();
  const { groups, scope } = workspace;
  const previous = initial.previous, places = useWorkflowPlaces(), record = initial.record ?? (previous && places.list.find(item => item.here && item.key === workflowKey(previous)));
  const [runsOn, runOn] = useState(() => record?.runsOn ?? places.here), choosesPlace = Boolean(places.server);
  const [original] = useState(state.workflows ?? []);
  const [id] = useState(() => previous?.id ?? crypto.randomUUID());
  const [draft, setDraft] = useState(() => ({
    workspaceId: scope?.id ?? 'all', mode: ['check', undefined].includes(initial.source) ? 'active' : 'observe', trigger: 'manual', notify: 'attention',
    success: 'Report verified findings, supporting evidence and anything that could not be checked.',
    prompt: initial.text ?? '', ...(initial.text ? suggestWorkflow(initial.text) : { source: initial.source ?? 'check' }),
    ...previous, ...(previous && { trigger: previous.trigger ?? 'schedule' }),
  }));
  const [busy, saving] = useState(false), [error, fail] = useState(''), [preview, show] = useState(false);
  const { source, workspaceId, trigger, mode, notify } = draft;
  const selected = groups.find(g => g.id === workspaceId);
  const options = connections(state, source, selected);
  const connection = options.find(o => o.connector === draft.connector &&
    (o.connectionId === draft.connectionId || o.projects?.includes(draft.connectionId))) ??
    (!draft.connectionId && options.length === 1 ? options[0] : null);
  const needsConnection = ['alerts', 'tickets'].includes(source);
  const webhooks = ['reviews', 'tickets'].includes(source);
  const scheduled = ['schedule', 'hybrid'].includes(trigger);
  const times = draft.times ?? (state.staged?.[source]?.length ? state.staged[source] : weekdayTimes[source]);
  const catchup = draft.catchup ?? state.staged?.catchup;
  const policy = {
    source, workspaceId, mode, trigger, notify, paused: true,
    ...(source === 'check' && { id, prompt: draft.prompt.trim(), success: draft.success.trim(), ...(draft.title && { title: draft.title }), ...(draft.acts && { acts: true, ...(draft.command?.trim() && { command: draft.command.trim() }) }), ...(draft.onTime && { onTime: true }), ...(draft.remind && { remind: true }), ...(draft.ends && !draft.remind && { ends: true }), ...(draft.execution && !draft.remind && { execution: draft.execution }) }),
    ...(connection && { connector: connection.connector, connectionId: connection.connectionId }),
    ...(scheduled && source !== 'reviews' && { ...(!draft.every && { times }), ...scheduleOf(draft) }),
    ...(source === 'reviews' && scheduled && catchup && { catchup }),
  };
  const others = original.filter(w => !previous || workflowKey(w) !== workflowKey(previous));
  const remote = choosesPlace && runsOn === places.server.id;
  const duplicate = !remote && others.some(w => workflowKey(w) === workflowKey(policy));
  const issue = source === 'check' && draft.prompt.length > 4000 ? 'Shorten this to 4,000 characters.'
    : duplicate ? 'This workspace already has that workflow. Edit it from the list.'
    : workspaceId !== 'all' && !selected ? 'Choose an available workspace.'
    : needsConnection && !connection ? 'Choose an enabled read connection.'
    : source === 'tickets' && mode === 'active' && !connection.read ? 'Active pickup needs permission to read tickets.'
    : source === 'reviews' && !state.projects.some(p => p.id !== state.homeProjectId && (!selected || selected.projectIds.includes(p.id))) ? 'Connect a repository to monitor tracked pull requests.'
    : ['hybrid','webhook'].includes(trigger) && !state.webhooks?.[source] ? 'Configure the signed receiver first.'
    : source === 'check' && (!policy.prompt || !policy.success) ? 'Describe the investigation and its success criteria.'
    : policy.times && (times.length > 24 || times.some(t => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) ? 'Use up to 24 times in 24-hour format.'
    : '';
  function change(patch) {
    setDraft({ ...draft, ...patch });
    fail('');
    show(false);
  }
  function reset(patch) {
    change({ connector: undefined, connectionId: undefined, mode: 'observe', ...patch });
  }
  async function save() {
    if (busy || issue) return;
    saving(true);
    try {
      if (choosesPlace || record) await places.change(record?.id, { policy, runsOn });
      else await saveWorkflows(original, [...others, policy]);
      window.dispatchEvent(new Event('dispatch-refresh'));
      saved(policy);
    } catch (e) { fail(e.message); saving(false); }
  }
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="jump-overlay"/>
      <Dialog.Content className="desk workflow-editor">
        <header className="desk-title"><Dialog.Title>{previous ? 'Edit workflow' : 'New workflow'}</Dialog.Title>
          <Dialog.Close aria-label="Cancel" disabled={busy}><X size={18}/></Dialog.Close>
        </header>
        <Dialog.Description>Save paused. You decide when it starts.</Dialog.Description>
        {initial.text && source !== 'check' && <blockquote>{initial.text}</blockquote>}
        <Select aria-label="Workflow type" icon={Workflow} value={source} disabled={Boolean(previous)}
          onChange={e => reset({ source: e.target.value, mode: e.target.value === 'check' ? 'active' : 'observe', trigger: 'manual', times: undefined, ...changeKind({ source: e.target.value }, 'weekdays') })}>
          {Object.entries(workflowSources).map(([key, spec]) => <option key={key} value={key}>{spec.label}</option>)}
        </Select>
        {source === 'check' && <textarea autoFocus rows={3} maxLength={4000} aria-label="What should happen"
          placeholder="What should dispatch do each time?" value={draft.prompt} onChange={e => change({ prompt: e.target.value })}/>}
        <div className="workflow-fields">
          <label>When<Select aria-label="Trigger" icon={CalendarClock} value={trigger} onChange={e => change({ trigger: e.target.value })}>
            <option value="manual">Manual only</option><option value="schedule">Schedule</option>
            {webhooks && <option value="hybrid" disabled={!state.webhooks?.[source]}>Webhook + schedule</option>}
            {webhooks && <option value="webhook" disabled={!state.webhooks?.[source]}>Webhook only</option>}
          </Select></label>
          <label>Scope<Select aria-label="Workflow scope" icon={Layers} value={workspaceId}
            onChange={e => reset({ workspaceId: e.target.value })}>
            <option value="all">All workspaces</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select></label>
        </div>
        {choosesPlace && <label>Runs on<Select aria-label="Runs on" icon={remote ? Server : Laptop} value={runsOn} onChange={e => { runOn(e.target.value); fail(''); }}>
          <option value={places.here}>{runsWhile(here)}</option><option value={places.server.id}>{runsWhile(places.server)}</option>
          {record && ![places.here, places.server.id].includes(record.runsOn) && <option value={record.runsOn}>{record.place}</option>}
        </Select></label>}
        {scheduled && (source === 'reviews' ? <p>{timing(policy)}{catchup && ' · Includes scheduled inbox catch-up'}</p> :
          <ScheduleFields draft={draft} times={times} change={change}/>)}
        {needsConnection && (options.length ? <label>Connection<Select aria-label="Read connection" value={connection?.key ?? ''}
          onChange={e => { const c = options.find(o => o.key === e.target.value); reset({ connector: c.connector, connectionId: c.connectionId }); }}>
          {!connection && <option value="">Choose a connection</option>}
          {options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
        </Select></label> : <Link href="/setup/integrations">Manage connections</Link>)}
        <div className="workflow-fields">
          {workflowSources[source].active && <label>Permission<Select aria-label="Permission" icon={Shield} value={draft.remind ? 'remind' : mode === 'active' && draft.acts ? 'acts' : mode}
            data-risk={source === 'check' ? Boolean(draft.acts) : mode === 'active'} onChange={e => change({ mode: e.target.value === 'observe' ? 'observe' : 'active', acts: e.target.value === 'acts' || undefined, remind: e.target.value === 'remind' || undefined })}>
            <option value="observe">Observe</option>
            <option value="active" disabled={source === 'tickets' && !connection?.read}>{source === 'check' ? 'Only reads files' : 'Active'}</option>
            {source === 'check' && <option value="remind">Only reminds you</option>}
            {source === 'check' && <option value="acts">Runs commands and changes things</option>}
          </Select></label>}
          <label>Notify in dispatch<Select aria-label="Notify in dispatch" icon={Bell} value={notify} onChange={e => change({ notify: e.target.value })}>
            <option value="attention">News and problems</option><option value="always">Every check</option><option value="never">History only</option>
          </Select></label>
        </div>
        {!preview && <p>{workflowAction(policy)}</p>}
        {source === 'check' && <details><summary>Success criteria</summary>
          <textarea aria-label="Success criteria" rows={2} maxLength={500} value={draft.success} onChange={e => change({ success: e.target.value })}/>
        </details>}
        {source === 'check' && draft.acts && <details open={Boolean(draft.command)}><summary>Command that decides first</summary>
          <textarea aria-label="Command that decides first" rows={2} maxLength={2000} placeholder="curl -sfo /dev/null https://example.com" value={draft.command ?? ''} onChange={e => change({ command: e.target.value })}/>
          <p>It costs nothing. When it succeeds there is nothing to do; when it fails, the agent starts with its output.</p>
        </details>}
        {preview && <section className="workflow-preview" aria-label="Workflow preview">
          <strong>{timing(policy)} · {selected?.name ?? 'All workspaces'}</strong>
          <p>{connection?.label} {workflowAction(policy)}</p>
          {source === 'check' && <p>{policy.prompt} · {policy.success}</p>}
          <small>Preview only. No checks, subscriptions or provider calls.</small>
        </section>}
        {(error || (issue && (source !== 'check' || draft.prompt || preview))) && <p role="alert">{error || issue}</p>}
        <footer className="desk-title">
          <button aria-expanded={preview} onClick={() => show(!preview)}><Eye size={16}/>Preview</button>
          <button className="desk-primary" disabled={busy || !!issue} onClick={save}>Save paused</button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
