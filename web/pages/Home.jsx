import { Dictate } from '@/components/Dictate';
import { Select } from '@/components/Select';
import { useEffect, useRef, useState } from 'react';
import { EditComposer } from '@/components/work/EditComposer';
import { TaskBoard } from '@/components/work/TaskBoard';
import { Briefing } from '@/components/work/Briefing';
import { AttachButton, AttachmentList, savedTaskImages, useAttachments } from '@/components/work/Attachments';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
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

import { sources } from './Workflows';
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
function Composer({ state, workspaceId, taskRef }) {
  const draftKey = workspaceId ? 'desk.draft.' + workspaceId : 'desk.draft';
  const [input, write] = useState(() => preference(draftKey));
  const [projectId, project] = useState('auto'),
    [mode, setMode] = useState('auto'),
    [access, setAccess] = useState(''),
    [model, setModel] = useState('');
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [topic, setReply] = useState(null);
  const current = topic && state.runs.find(row => row.id === topic.id);
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!current || !terminal.has(current.status)) return;
    let stale = false;
    api('/api/director/messages/' + current.id).then(value => {
      if (!stale) setAnswer(value);
    }).catch(() => {}); // The summary and full task link remain available.
    return () => { stale = true; };
  }, [current?.id, current?.status]);
  const waiting = topic && (!current || !terminal.has(current.status));
  const reply = waiting ? topic : current?.resumable && !current.supersededBy ? current : null;
  const [advanced, options] = useState(false),
    [response, show] = useState(null),
    [question, ask] = useState(null);
  const [dictating, listen] = useState(false);
  const attachments = useAttachments(draftKey, fail);
  const selected = state.projects.find((p) => p.id === projectId);
  const models = state.modelCatalog?.models ?? [];
  function edit(value) {
    write(value);
    savePreference(draftKey, value);
    ask(null);
    show(null);
    fail('');
  }
  async function send(request) {
    if (dictating || busy || waiting || attachments.documents.reading || !request.input.trim()) return;
    setBusy(true);
    fail('');
    ask(null);
    show(null);
    try {
      if (!reply && (request.kind === 'save' || /^\/todo\s+/.test(request.input))) {
        await api('/api/tasks', { ...request, workspaceId, kind: mode === 'answer' ? 'answer' : undefined,
          input: request.input.replace(/^\/todo\s+/, ''), ...savedTaskImages(attachments) });
        edit('');
        attachments.clear();
        show({ message: 'Saved to Todo.' });
        refresh();
        return;
      }
      if (request.kind === 'search') {
        const rows = await api('/api/director/search?q=' + encodeURIComponent(request.input));
        const matches = rows.filter(row => state.runs.some(run => run.id === row.id));
        show({ message: matches.length ? 'Matching work' : 'No matching work.', rows: matches });
        return;
      }
      if (reply) {
        const next = await api('/api/runs/' + reply.id + '/followup', { input: request.input, ...attachments.payload() });
        setReply(next.kind === 'answer' ? { id: next.id, title: reply.title } : null);
      } else {
        const result = await api('/api/director/messages', { ...request, workspaceId, ...attachments.payload() });
        if (result.confirm) {
          ask({ kind: result.confirm, request });
          return;
        }
        if (result.message) {
          edit('');
          show(result);
          refresh();
          return;
        }
        if (result.kind === 'answer') setReply({ id: result.id, title: request.input.split('\n')[0].slice(0, 96) });
        if (result.kind === 'change') {
          edit('');
          attachments.clear();
          show({ message: 'Task submitted.', rows: [{ id: result.id, title: request.input.split('\n')[0].slice(0, 96), state: 'Open task' }] });
          refresh();
          return;
        }
      }
      edit('');
      attachments.clear();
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
  const choose = patch => send({ ...question.request, ...patch });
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
        ref={taskRef}
        maxLength={12000}
        onPaste={attachments.pasted.paste}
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
      <AttachmentList attachments={attachments} busy={busy}/>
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
            </>
          )}
        </div>
      )}
      <div className="desk-tools desk-actions">
        {!reply &&
          mode === 'auto' &&
          !input &&
          ['Brief me', 'Show my tickets', "What's blocking my PRs?"].map((text) => (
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
        <Dictate disabled={busy} onBusy={listen} onError={fail} onText={text => {
          const draft = input.trimEnd() + (input.trim() ? ' ' : '') + text;
          if (draft.length > 12000) return fail('Dictation exceeds the draft limit. Shorten the draft first.');
          edit(draft);
          taskRef.current?.focus();
        }}/>
        {dictating && <small role="status">Dictating on this Mac…</small>}
        {mode !== 'search' && <AttachButton attachments={attachments} disabled={busy}/>}
        {!reply && mode !== 'search' && input.trim() && <button type="button" disabled={busy || dictating || attachments.documents.reading}
          onClick={() => send({ input, kind: 'save', projectId, execution: model ? JSON.parse(model) : 'auto' })}>Save task</button>}
        <button type="submit" className="desk-primary" disabled={busy || dictating || attachments.documents.reading || waiting || !input.trim() || Boolean(question)}>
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
                  ? 'Pause all workflows, including webhooks? Work already started will continue.'
                  : 'Resume all workflows? Active workflows may start agents. Publishing requires a separate action.')}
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
          {response.rows?.map((r, index) =>
            r.id ? (
              <Link className="desk-row" key={r.id + ':' + index} href={'/runs/' + r.id}>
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
      {!response && topic && current && <article className="desk-reply" aria-live="polite">
        <p>{(answer?.id === current.id && answer.answer) || current.question || current.excerpt || state.labels[current.status]}</p>
        <Link href={'/runs/' + current.id}>Open conversation <ArrowUpRight size={14}/></Link>
      </article>}
    </form>
  );
}
const layouts = {
  Director: [],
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
export function Home() {
  const workspace = useDesktopWorkspace(), { state, scope } = workspace;
  const { loaded } = useWorkspace(), view = boardView(state);
  const [editing, setEditing] = useState(null), [filter, setFilter] = useState('');
  const taskRef = useRef(null), boardRef = useRef(null);
  useEffect(() => {
    const reveal = () => {
      if (location.hash !== '#tasks') return;
      setFilter('');
      requestAnimationFrame(() => boardRef.current?.scrollIntoView({ block: 'start' }));
    };
    const focus = event => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.target.closest('input, textarea, select, [role="application"], [contenteditable]')) return;
      event.preventDefault();
      taskRef.current?.focus();
    };
    reveal();
    window.addEventListener('popstate', reveal);
    window.addEventListener('keydown', focus);
    return () => { window.removeEventListener('popstate', reveal); window.removeEventListener('keydown', focus); };
  }, []);
  useEffect(() => { setEditing(null); setFilter(''); }, [scope?.id]);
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
            <WorkspacePicker workspace={workspace}/>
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
        <div hidden={Boolean(editing)}>
          <Composer key={scope?.id ?? 'all'} state={state} workspaceId={scope?.id} taskRef={taskRef}/>
        </div>
        {editing && <EditComposer key={editing.id} target={editing} taskRef={taskRef} onDone={() => setEditing(null)}/>}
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
                    href={key === 'terminal' ? '/sessions' : key === 'automation' ? '/workflows' : '/#tasks'}
                  >
                    <ArrowUpRight size={17} />
                  </Link>
                </header>
                {key === 'terminal' ? (
                  <Sessions key={scope?.id ?? "all"} embedded />
                ) : key === 'automation' ? (
                  <>
                    {state.workflows?.map((w) => (
                      <Link className="desk-row" href="/workflows" key={(w.workspaceId ?? w.projectId) + w.source}>
                        {sources[w.source]} · {w.workspaceId === 'all' ? 'All repositories' : workspace.groups.find(g => g.id === w.workspaceId)?.name ?? state.projects.find(p => p.id === w.projectId)?.name}
                        <small>{state.paused ? 'Paused' : w.mode}</small>
                      </Link>
                    ))}
                    {!state.workflows?.length && (
                      <Link className="desk-row" href="/workflows">
                        Configure workflows →
                      </Link>
                    )}
                    {state.activity?.[0] && (
                      <Link href="/workflows" className="desk-row">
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
        <Briefing view={view} filter={filter} choose={setFilter}/>
        <section id="tasks" ref={boardRef}>
          <TaskBoard runs={state.runs} tasks={state.tasks} board={state.board} onEdit={setEditing} filter={filter}/>
        </section>
      </div>
    </main>
  );
}
