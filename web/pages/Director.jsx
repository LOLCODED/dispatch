import { Select } from '@/components/Select';
import { useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  CircleCheck,
  GripVertical,
  Inbox,
  PanelsTopLeft,
  Search,
  Settings2,
  SquareTerminal,
  Waypoints,
  Workflow,
} from 'lucide-react';
import { usePreference, setPreference } from '@/lib/server-preferences';
import { api, Link, preference, savePreference, terminal, useWorkspace } from '@/lib/workspace';
import { boardView, askOf } from '@/lib/board.mjs';
import { Sessions } from './Sessions';

const sources = { tickets: 'Ticket queue', reviews: 'Pull request reviews', alerts: 'Service alerts' };
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
export function Activity() {
  const { state } = useWorkspace(),
    { workflows = [], activity = [] } = state;
  const [project, setProject] = useState(''),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const id = project || state.projects[0]?.id;
  async function run(fn) {
    setBusy(true);
    fail('');
    try {
      await fn();
      refresh();
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  const [confirming, confirm] = useState(null);
  const [chosen, choose] = useState('');
  const available = state.sources?.filter((c) => c.projects.includes(id)) ?? [];
  const ticket =
    available.find((c) => c.id === chosen) ||
    available.find((c) => c.id === workflows.find((p) => p.source === 'tickets' && p.projectId === id)?.connector) ||
    available.find((c) => c.tickets) ||
    available[0];
  function change(source, mode, approved = false) {
    if (mode === 'active' && !approved) {
      confirm(source);
      return;
    }
    confirm(null);
    const value = workflows.filter((p) => p.projectId !== id || p.source !== source);
    const connector = source === 'tickets' ? ticket?.id : available.find((c) => !c.tickets)?.id;
    const times = workflows.find((w) => w.projectId === id && w.source === source)?.times ?? state.staged?.[source];
    const catchup =
      source === 'reviews' &&
      (workflows.find((w) => w.projectId === id && w.source === source)?.catchup ?? state.staged?.catchup);
    if (mode)
      value.push({
        ...(catchup && { catchup }),
        source,
        projectId: id,
        mode,
        connector,
        ...(Array.isArray(times) && times.length && { times }),
      });
    run(() => api('/api/settings', { key: 'director.workflows', value }));
  }
  return (
    <main className="desk">
      <div className="desk-body">
        <div className="desk-title">
          <h1>Activity</h1>
          <button disabled={!workflows.length || busy || state.paused} onClick={() => run(() => api('/api/director/scan', {}))}>
            Check all now
          </button>
        </div>
        <div className="desk-tools">
          <Select
            aria-label="Project"
            value={id || ''}
            onChange={(e) => {
              setProject(e.target.value);
              choose('');
              confirm(null);
            }}
          >
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Link href={id ? '/admin/projects/' + id : '/admin/projects/new'}>
            {id ? 'Configure connectors' : 'Add a project'} <ArrowUpRight size={14} />
          </Link>
        </div>
        <p>
          Observe records candidates without starting workers. Active uses your project’s configured providers and integrations.
        </p>
        {state.paused && <p>All workflows are paused. Ask Dispatch to resume workflows.</p>}
        {state.staged && (
          <section className="desk-card">
            <strong>Imported schedule drafts</strong>
            <p>
              Choose Observe below to use the imported weekday times. The {state.staged.reviews} review jobs, including{' '}
              {state.staged.webhooks} webhooks, share tracked PR monitoring. Catch-up checks open PRs involving you on the project
              base
              {state.staged.catchup.weekdays.length ? ' weekdays at ' + state.staged.catchup.weekdays.join(', ') : ''}
              {state.staged.catchup.daily.length ? ' and daily at ' + state.staged.catchup.daily.join(', ') : ''}. Replies and
              webhook forwarding are off. Unmapped tasks · {state.staged.unmapped}.
            </p>
          </section>
        )}
        {available.length > 1 && (
          <div className="desk-tools">
            <Select
              aria-label="Ticket source"
              disabled={workflows.some((w) => w.projectId === id && w.source === 'tickets')}
              value={ticket?.id}
              onChange={(e) => {
                choose(e.target.value);
                confirm(null);
              }}
            >
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <small>Turn the ticket queue off to change its source.</small>
          </div>
        )}
        {Object.entries(sources).map(([key, label]) => (
          <div className="desk-row" key={key}>
            <strong>{label}</strong>
            <small>
              {key === 'reviews'
                ? 'Tracked PRs · every 5 minutes'
                : key === 'alerts'
                  ? 'Read only · weekdays at ' +
                    (workflows.find((w) => w.projectId === id && w.source === key)?.times?.join(', ') ||
                      state.staged?.alerts?.join(', ') ||
                      '08:30')
                  : (ticket?.name || 'Connect a ticket source') +
                    ' · weekdays at ' +
                    (workflows.find((w) => w.projectId === id && w.source === key)?.times?.join(', ') ||
                      state.staged?.tickets?.join(', ') ||
                      '09:00, 12:30, 16:00')}
            </small>
            <Select
              disabled={busy || !id}
              aria-label={label}
              value={workflows.find((p) => p.projectId === id && p.source === key)?.mode || ''}
              onChange={(e) => change(key, e.target.value)}
            >
              <option value="">Off</option>
              <option value="observe">Observe</option>
              <option value="active">Active</option>
            </Select>
          </div>
        ))}
        {confirming && (
          <div className="desk-question">
            <p>
              Start {sources[confirming]} for {state.projects.find((p) => p.id === id)?.name}? This may run agents and use enabled
              delivery actions.
            </p>
            <div className="desk-tools">
              <button disabled={busy} onClick={() => change(confirming, 'active', true)}>
                Activate
              </button>
              <button onClick={() => confirm(null)}>Cancel</button>
            </div>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <h2>Recent checks</h2>
        {!activity.length && <p>No checks have run yet.</p>}
        {activity.map((item) => (
          <div key={item.id} className="desk-row">
            <small>
              {new Date(item.at).toLocaleString()} · {state.projects.find((p) => p.id === item.project)?.name} ·{' '}
              {sources[item.source]}
            </small>
            {item.run ? <Link href={'/runs/' + item.run}>{item.message}</Link> : item.message}
          </div>
        ))}
      </div>
    </main>
  );
}

function Composer() {
  const { state } = useWorkspace();
  const [input, write] = useState(() => preference('desk.draft'));
  const [projectId, project] = useState('auto'),
    [mode, setMode] = useState('auto'),
    [access, setAccess] = useState(''),
    [model, setModel] = useState('');
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [topic, setReply] = useState(null);
  const current = topic && state.runs.find(row => row.id === topic.id);
  const waiting = topic && (!current || !terminal.has(current.status));
  const reply = waiting ? topic : current?.resumable && !current.supersededBy ? current : null;
  const [advanced, options] = useState(false),
    [response, show] = useState(null),
    [question, ask] = useState(null);
  const delivery = usePreference('desktop.delivery');
  const selected = state.projects.find((p) => p.id === projectId);
  const models = state.modelCatalog?.models ?? [];
  function edit(value) {
    write(value);
    savePreference('desk.draft', value);
    ask(null);
    show(null);
    fail('');
  }
  async function send(request, remember = false) {
    if (busy || waiting || !request.input.trim()) return;
    setBusy(true);
    fail('');
    ask(null);
    show(null);
    try {
      if (request.kind === 'search') {
        const rows = await api('/api/director/search?q=' + encodeURIComponent(request.input));
        show({ message: rows.length ? 'Matching work' : 'No matching work.', rows });
        return;
      }
      if (reply) {
        const next = await api('/api/runs/' + reply.id + '/followup', { input: request.input });
        setReply(next.kind === 'answer' ? { id: next.id, title: reply.title } : null);
      } else {
        const result = await api('/api/director/messages', request);
        if (result.confirm) {
          ask({ kind: result.confirm, request });
          return;
        }
        if (result.message) {
          show(result);
          return;
        }
        if (result.kind === 'answer') setReply({ id: result.id, title: request.input.split('\n')[0].slice(0, 96) });
        if (remember) setPreference('desktop.delivery', { ...delivery, [request.projectId]: request.localOnly ? 'local' : 'pr' });
      }
      edit('');
      refresh();
    } catch (e) {
      if (e.question) ask({ ...e.question, request });
      else fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    if (!question)
      send({
        input,
        projectId,
        kind: mode,
        execution: model ? JSON.parse(model) : 'auto',
        ...(access && mode !== 'answer' && { access }),
      });
  }
  async function pause(paused) {
    setBusy(true);
    try {
      await api('/api/settings', { key: 'director.paused', value: paused });
      edit('');
      show({ message: paused ? 'Workflows paused. Existing tasks keep running.' : 'Workflows resumed.' });
      refresh();
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  const choose = (patch, remember = false) => send({ ...question.request, ...patch }, remember);
  const projectName = selected?.name ?? (state.projects.length === 1 ? state.projects[0].name : null);
  return (
    <form className="desk-compose" onSubmit={submit}>
      <div className="desk-tools desk-presence">
        <svg className={'desk-signal' + (busy ? ' busy' : '')} aria-hidden="true" viewBox="0 0 32 32" fill="none">
          <path fill="currentColor" d="M5 11Q6 7 12 7h8q7 0 8 7l1 6q0 5-6 5H12l-7 4 1-5q-4-1-3-7z" />
          <path stroke="var(--card)" strokeWidth="3" strokeLinecap="round" d="M12 15v3m9-3v3" />
          <path stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="m16 8 3-5" />
          <circle cx="19" cy="3" r="2" fill="currentColor" />
        </svg>
        <strong>Dispatch{reply ? ' · ' + reply.title : busy ? ' · Sending…' : projectName ? ' · ' + projectName : ''}</strong>
        {reply ? (
          <button
            type="button"
            onClick={() => {
              setReply(null);
              ask(null);
            }}
          >
            New topic
          </button>
        ) : (
          <button type="button" aria-expanded={advanced} onClick={() => options(!advanced)}>
            <Settings2 size={14} />
            {mode === 'auto' ? 'Options' : mode === 'search' ? 'Search history' : mode === 'answer' ? 'Read only' : 'Delegate'}
          </button>
        )}
      </div>
      <textarea
        aria-label="Request"
        disabled={busy}
        placeholder={
          reply
            ? 'Continue this conversation…'
            : mode === 'search'
              ? 'Search tasks, branches and pull requests…'
              : 'Ask a question, paste a ticket or tell me what to handle…'
        }
        value={input}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.repeat) submit(e);
        }}
      />
      {advanced && !reply && (
        <div className="desk-tools desk-options" onChangeCapture={() => ask(null)}>
          <Select
            aria-label="Action"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              ask(null);
              show(null);
            }}
          >
            <option value="auto">Auto</option>
            <option value="answer">Ask · read only</option>
            <option value="change">Delegate</option>
            <option value="search">Search history</option>
          </Select>
          {mode !== 'search' && (
            <>
              <Select
                aria-label="Repository"
                value={projectId}
                onChange={(e) => {
                  project(e.target.value);
                  setAccess('');
                  ask(null);
                  show(null);
                }}
              >
                <option value="auto">Auto project</option>
                {state.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Model"
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  ask(null);
                }}
              >
                <option value="">Auto model</option>
                {models.map((m) => (
                  <option key={m.provider + m.model} value={JSON.stringify({ provider: m.provider, model: m.model })}>
                    {m.provider} · {m.model}
                  </option>
                ))}
              </Select>
              {mode !== 'answer' && (
                <Select
                  aria-label="Worker access"
                  value={access}
                  onChange={(e) => {
                    setAccess(e.target.value);
                    ask(null);
                  }}
                >
                  <option value="">
                    Default · {['worktrees', 'full'].includes(selected?.access) ? selected.access : state.accessMode}
                  </option>
                  <option value="full">Full access</option>
                  <option value="home">Home sandbox</option>
                  <option value="worktrees">Worktrees only</option>
                </Select>
              )}
              {Object.keys(delivery).length > 0 && (
                <button type="button" onClick={() => setPreference('desktop.delivery', {})}>
                  Forget delivery choices
                </button>
              )}
            </>
          )}
        </div>
      )}
      <div className="desk-tools desk-actions">
        {!reply &&
          mode === 'auto' &&
          !input &&
          ['Brief me', 'Show my tickets', state.paused ? 'Resume workflows' : 'Pause workflows'].map((text) => (
            <button
              type="button"
              disabled={busy}
              key={text}
              onClick={() => {
                edit(text);
                send({ input: text, kind: 'auto', projectId });
              }}
            >
              {text}
            </button>
          ))}
        {reply && <small role="status">{waiting ? 'Waiting for a reply…' : reply.kind === 'answer' ? 'Read-only conversation' : 'Continuing task'}</small>}
        <button type="submit" className="desk-primary" disabled={busy || waiting || !input.trim() || Boolean(question)}>
          {mode === 'search' ? <Search size={15} /> : <ArrowUp size={15} />}
          {mode === 'search' ? 'Find' : 'Send'}
        </button>
      </div>
      {question && (
        <section className="desk-question" role="group" aria-label="Dispatch question">
          <p>
            {question.text ||
              (question.kind === 'clarify'
                ? 'Should I investigate or make changes?'
                : question.kind === 'pause'
                  ? 'Pause all scheduled pickup? Work already started will continue.'
                  : 'Resume all workflows? Active workflows may start work and open pull requests.')}
          </p>
          <div className="desk-tools">
            {question.kind === 'repository' &&
              question.candidates.map((p) => (
                <button type="button" key={p.id} onClick={() => choose({ projectId: p.id, routingAnswer: true })}>
                  {p.name}
                </button>
              ))}
            {question.kind === 'branch' &&
              question.options.map((o) => (
                <button type="button" key={o.template} onClick={() => choose({ branch: o.template })}>
                  {o.label}
                </button>
              ))}
            {question.kind === 'connector' && <Link href={'/admin/projects/' + question.projectId}>Configure ticket reads</Link>}
            {question.kind === 'clarify' && (
              <>
                <button type="button" onClick={() => choose({ kind: 'answer' })}>
                  Read only
                </button>
                <button type="button" onClick={() => choose({ kind: 'change' })}>
                  Make changes
                </button>
              </>
            )}
            {question.kind === 'delivery' && (
              <>
                <button type="button" onClick={() => choose({ projectId: question.projectId, localOnly: true }, true)}>
                  Keep local for this project
                </button>
                <button type="button" onClick={() => choose({ projectId: question.projectId, localOnly: false }, true)}>
                  Open PRs for this project
                </button>
              </>
            )}
            {['pause', 'resume'].includes(question.kind) && (
              <button type="button" disabled={busy} onClick={() => pause(question.kind === 'pause')}>
                {question.kind === 'pause' ? 'Pause all' : 'Resume all'}
              </button>
            )}
            <button type="button" onClick={() => ask(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      {error && (
        <p role="alert">
          {error} <Link href="/setup/integrations">Integrations</Link>
        </p>
      )}
      {response && (
        <section className="desk-question" aria-live="polite">
          <p>{response.message}</p>
          {response.rows?.map((r) =>
            r.id ? (
              <Link className="desk-row" key={r.id} href={'/runs/' + r.id}>
                {r.title}
                <small>{r.state}</small>
              </Link>
            ) : (
              <div className="desk-row" key={r.input}>
                <span>
                  {r.title}
                  <small>
                    {r.state} · {r.input}
                  </small>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    edit(r.input);
                    project(r.projectId || 'auto');
                    setMode('auto');
                    setAccess('');
                    setModel('');
                  }}
                >
                  Use ticket
                </button>
              </div>
            ),
          )}
        </section>
      )}
      {!response && state.messages?.length > 0 && (
        <details className="desk-chat" open>
          <summary>Recent conversation</summary>
          {state.messages.map((message) => {
            const run = state.runs.find((row) => row.id === message.id);
            if (!run) return null;
            return (
              <article key={run.id}>
                <Link href={'/runs/' + run.id}>
                  <strong>{message.question}</strong> <ArrowUpRight size={13} />
                </Link>
                <p>{message.answer || state.labels[run.status]}</p>
                <div className="desk-tools">
                  <small>
                    {run.project.name} · {message.provider} · {run.kind === 'answer' ? 'read only' : message.access} ·{' '}
                    {state.labels[run.status]}
                  </small>
                  {reply?.id !== run.id && run.resumable && !run.supersededBy && ['ready', 'failed', 'blocked'].includes(run.status) && (
                    <button type="button" onClick={() => setReply(run)}>
                      Follow up
                    </button>
                  )}
                  <Link href={'/runs/' + run.id}>Open work</Link>
                </div>
              </article>
            );
          })}
        </details>
      )}
    </form>
  );
}
const layouts = {
  Director: ['decision', 'active', 'review', 'automation'],
  Workspace: ['terminal', 'active', 'decision'],
  Overview: ['active', 'automation', 'decision', 'review', 'completed'],
};
const cards = {
  decision: ['Needs you', Inbox],
  active: ['In progress', Waypoints],
  review: ['Ready for review', CircleCheck],
  completed: ['Completed', CircleCheck],
  automation: ['Workflows', Workflow],
  terminal: ['Sessions', SquareTerminal],
};
export function Director() {
  const { state, loaded } = useWorkspace(),
    view = boardView(state);
  const layout = usePreference('desktop.layout'),
    [custom, toggle] = useState(false);
  const heights = usePreference('desktop.heights');
  const panels = usePreference('desktop.panels');
  const visible = panels[layout] ?? layouts[layout];
  function save(order) {
    const next = { ...panels, [layout]: order };
    setPreference('desktop.panels', next);
  }
  function move(from, to) {
    const list = [...visible];
    list.splice(to, 0, ...list.splice(from, 1));
    save(list);
  }
  return (
    <main className="desk">
      <div className="desk-body">
        <div className="desk-title">
          <h1>{layout === 'Director' ? 'Home' : layout}</h1>
          <div className="desk-tools">
            <PanelsTopLeft size={15} />
            <Select
              value={layout}
              aria-label="Home layout"
              onChange={(e) => {
                setPreference('desktop.layout', e.target.value);
              }}
            >
              {Object.keys(layouts).map((k) => (
                <option key={k} value={k}>
                  {k === 'Director' ? 'Focus' : k}
                </option>
              ))}
            </Select>
            <button onClick={() => toggle(!custom)} aria-pressed={custom}>
              <Settings2 size={15} /> Customize
            </button>
          </div>
        </div>
        {custom && (
          <div className="desk-tools">
            {Object.entries(cards).map(([k, [name]]) => (
              <button
                key={k}
                aria-pressed={visible.includes(k)}
                onClick={() => save(visible.includes(k) ? visible.filter((v) => v !== k) : [...visible, k])}
              >
                {name}
              </button>
            ))}
            <button
              onClick={() => {
                save(layouts[layout]);
                setPreference('desktop.heights', {});
              }}
            >
              Reset
            </button>
          </div>
        )}
        {loaded && !state.projects.length && (
          <p>
            <Link href="/admin/projects/new">
              Connect a trusted project <ArrowUpRight size={14} />
            </Link>{' '}
            or <Link href="/sessions">open a terminal</Link>. Full access lets agents use your account and network.
          </p>
        )}
        {layout !== 'Workspace' && <Composer />}
        {view.todo.length > 0 && (
          <div className="desk-tools">
            <Link href="/#tasks">{view.todo.length} saved · Open Work <ArrowUpRight size={14} /></Link>
          </div>
        )}
        <div className="desk-grid">
          {visible.map((key, i) => {
            const [name, Icon] = cards[key],
              entries = key === 'active' ? [...view.active, ...view.reviewing, ...view.queued] : view[key];
            return (
              <section
                className={'desk-card desk-widget-' + key}
                key={key}
                style={heights[key] ? { height: heights[key] } : undefined}
                onPointerUp={(e) => {
                  const el = e.currentTarget;
                  if (el.style.height && el.offsetHeight !== heights[key])
                    setPreference('desktop.heights', { ...heights, [key]: el.offsetHeight });
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const from = visible.indexOf(e.dataTransfer.getData('application/dispatch-card'));
                  if (from >= 0) move(from, i);
                }}
              >
                <header draggable onDragStart={(e) => e.dataTransfer.setData('application/dispatch-card', key)}>
                  <GripVertical size={14} />
                  <Icon size={16} />
                  {name} {entries && <small>{entries.length}</small>}
                  {custom && i > 0 && <button onClick={() => move(i, i - 1)}>Earlier</button>}
                  <Link
                    aria-label={'Open ' + name}
                    href={key === 'terminal' ? '/sessions' : key === 'automation' ? '/activity' : '/#tasks'}
                  >
                    <ArrowUpRight size={17} />
                  </Link>
                </header>
                {key === 'terminal' ? (
                  <Sessions embedded />
                ) : key === 'automation' ? (
                  <>
                    {state.workflows?.map((w) => (
                      <Link className="desk-row" href="/activity" key={w.projectId + w.source}>
                        {sources[w.source]} · {state.projects.find((p) => p.id === w.projectId)?.name}
                        <small>{state.paused ? 'Paused' : w.mode}</small>
                      </Link>
                    ))}
                    {!state.workflows?.length && (
                      <Link className="desk-row" href="/activity">
                        Configure a work source →
                      </Link>
                    )}
                    {state.activity?.[0] && (
                      <Link href="/activity" className="desk-row">
                        {state.activity[0].message}
                      </Link>
                    )}
                  </>
                ) : entries.length ? (
                  entries
                    .filter((entry) => entry.latest)
                    .slice(0, 6)
                    .map((entry) => (
                      <Link key={entry.key} className="desk-row" href={'/runs/' + entry.latest.id}>
                        <span>
                          {entry.title}
                          {key === 'decision' && <small>{askOf(entry.latest).text}</small>}
                        </span>
                        <small>
                          {entry.latest.project?.name} · {state.labels[entry.latest.status]}
                        </small>
                      </Link>
                    ))
                ) : (
                  <p>{key === 'decision' ? 'Nothing needs your attention.' : 'No tasks in this group.'}</p>
                )}
              </section>
            );
          })}
        </div>
        {layout === 'Workspace' && <Composer />}
      </div>
    </main>
  );
}
