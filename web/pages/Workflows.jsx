import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Select } from '@/components/Select';
import { api, Link, useWorkspace } from '@/lib/workspace';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';

export const sources = { tickets: 'Ticket queue', reviews: 'Pull request reviews', alerts: 'Service alerts' };
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));

export function Workflows() {
  const workspace = useDesktopWorkspace(), { scope, groups } = workspace;
  return <main className="desk">
    <div className="desk-body">
      <div className="desk-title">
        <h1>Workflows</h1>
        <div className="desk-tools"><WorkspacePicker workspace={workspace}/></div>
      </div>
      <WorkflowList key={scope?.id ?? 'all'} workspace={workspace}/>
      <RecentChecks groups={groups}/>
    </div>
  </main>;
}

function RecentChecks({ groups }) {
  const { state } = useWorkspace();
  return <>
    <h2>Recent checks</h2>
    {!state.activity?.length && <p>No checks have run yet.</p>}
    {state.activity?.map(item => <div key={item.id} className="desk-row">
      <small>{new Date(item.at).toLocaleString()} · {item.project === 'all' ? 'All repositories' :
        groups.find(g => g.id === item.project)?.name ?? state.projects.find(p => p.id === item.project)?.name ?? 'Earlier workspace'} · {sources[item.source]}</small>
      {item.run ? <Link href={'/runs/' + item.run}>{item.message}</Link> : item.message}
    </div>)}
  </>;
}

function WorkflowList({ workspace }) {
  const { state, scope } = workspace, { workflows = [], webhooks = {} } = state;
  const { state: all } = useWorkspace();
  const owner = scope?.id ?? 'all';
  const [busy, setBusy] = useState(false), [error, fail] = useState('');
  const [draft, setDraft] = useState({}), [pending, confirm] = useState(null);
  async function run(fn) {
    setBusy(true);
    fail('');
    confirm(null);
    try { await fn(); refresh(); }
    catch (e) { fail(e.message); }
    finally { setBusy(false); }
  }
  function save(previous, policy) {
    const value = workflows.filter(w => w !== previous);
    if (policy) value.push(policy);
    run(() => api('/api/settings', { key: 'director.workflows', value }));
  }
  const find = source => workflows.find(w => w.source === source && w.workspaceId === owner);
  const older = workflows.filter(w => !w.workspaceId);
  return <>
    <div className="desk-tools">
      <small>{state.paused ? 'All workflows paused' : 'Observe reports eligible work. Active can start agents. Publication stays manual.'}</small>
      <Link href="/setup/integrations">Connections <ArrowUpRight size={14}/></Link>
      <button disabled={busy || !workflows.length || state.paused} onClick={() => run(() => api('/api/director/scan', {}))}>Check all now</button>
    </div>
    {Object.entries(sources).map(([source, label]) => {
      const current = find(source);
      const available = (state.sources ?? []).filter(c => source === 'alerts' ? !c.tickets : source === 'tickets')
        .flatMap(c => state.projects.filter(p => c.projects.includes(p.id)).map(p => ({
          key: c.id + '/' + p.id, name: c.name, label: c.name + ' · ' + p.name, connector: c.id, connectionId: p.id,
        })));
      const selection = current ? current.connector + '/' + current.connectionId : draft[source]?.connection;
      const connection = selection ? available.find(c => c.key === selection) : available.find(c => state.sources.find(item => item.id === c.connector)?.tickets) ?? available[0];
      const trigger = current?.trigger ?? draft[source]?.trigger ?? 'schedule';
      const times = source === 'reviews' ? undefined : current?.times ?? state.staged?.[source];
      const caption = source === 'reviews' ? 'Tracked pull requests across the workspace' : connection?.name || 'Enable a read connection';
      const cadence = source === 'reviews' ? (trigger === 'hybrid' ? 'Every 30 minutes' : 'Every 5 minutes') : 'Weekdays at ' + (times?.join(', ') || (source === 'tickets' ? '09:00, 12:30, 16:00' : '08:30'));
      function change(mode) {
        if (!mode) return save(current, null);
        const policy = { source, workspaceId: owner, mode, trigger,
          ...(connection && { connector: connection.connector, connectionId: connection.connectionId }),
          ...(times?.length && { times }),
          ...(source === 'reviews' && state.staged?.catchup && { catchup: state.staged.catchup }),
        };
        if (mode === 'active') confirm(policy);
        else save(current, policy);
      }
      const update = patch => { confirm(null); setDraft({ ...draft, [source]: { ...draft[source], ...patch } }); };
      return <section className="workflow-row" key={source}>
        <div><strong>{label}</strong><p>{caption} · {trigger === 'webhook' ? 'On notification' : cadence}</p></div>
        <div className="desk-tools">
          {available.length > 1 && <Select aria-label={label + ' connection'} value={connection?.key ?? ''}
            disabled={busy || Boolean(current)} onChange={e => update({ connection: e.target.value })}>
            {available.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </Select>}
          {source !== 'alerts' && <Select aria-label={label + ' trigger'} value={trigger} disabled={busy || Boolean(current)}
            onChange={e => update({ trigger: e.target.value })}>
            <option value="schedule">Schedule</option>
            <option value="hybrid" disabled={!webhooks[source]}>Webhook + schedule</option>
            <option value="webhook" disabled={!webhooks[source]}>Webhook only</option>
          </Select>}
          <Select aria-label={label} value={current?.mode || ''} disabled={busy || (!current && (!state.projects.length || (source !== 'reviews' && !connection)))}
            onChange={e => change(e.target.value)}>
            <option value="">Off</option><option value="observe">Observe</option><option value="active">Active</option>
          </Select>
        </div>
      </section>;
    })}
    {pending && <section className="desk-question">
      <p>Activate {sources[pending.source]} for {scope?.name ?? 'all connected repositories'}? Eligible work can start agents.</p>
      <div className="desk-tools">
        <button disabled={busy} onClick={() => save(find(pending.source), pending)}>Activate</button>
        <button onClick={() => confirm(null)}>Cancel</button>
      </div>
    </section>}
    {error && <p role="alert">{error}</p>}
    <details className="workflow-help">
      <summary>Webhook setup and timing</summary>
      <p>Signed notifications request a fresh check after a two-second burst window. A schedule can catch missed notifications. Turn a workflow off to change its trigger or connection.</p>
      <p>PR receiver · {webhooks.reviews ? 'Configured' : 'Off'} · /hooks/reviews</p>
      <p>Ticket receiver · {webhooks.tickets ? 'Configured' : 'Off'} · /hooks/tickets · Workspace ID {owner}</p>
      <p>Use a trusted forwarder and a separate local secret for each source. See the desktop guide. No public listener is installed.</p>
    </details>
    {older.length > 0 && <section>
      <h2>Earlier repository workflows</h2>
      {older.map(w => <div className="desk-row" key={w.projectId + w.source}>
        {sources[w.source]} · {all.projects.find(p => p.id === w.projectId)?.name} · {w.mode}
        <button disabled={busy} onClick={() => save(w, null)}>Turn off</button>
      </div>)}
    </section>}
  </>;
}
