import { Problem } from '@/components/ui/notice';
import { Dictate } from '@/components/Dictate';
import { WorkflowEditor } from '@/components/WorkflowEditor';
import { workflowRequest } from '../../src/workflow-definition.mjs';
import { Popover } from 'radix-ui';
import { usePreferences } from '@/lib/preferences';
import { usePreference } from '@/lib/server-preferences';
import { ActionPreview, previewAction } from '@/components/ActionPreview';
import { ModelPicker } from '@/components/ModelPicker';
import { RunModel } from '@/components/run/RunModel';
import { modelKey, providerName } from '@/lib/providers.mjs';
import { SearchSelect } from '@/components/SearchSelect';
import { Select } from '@/components/Select';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { EditComposer } from '@/components/work/EditComposer';
import { TaskBoard } from '@/components/work/TaskBoard';
import { AllWork, Briefing } from '@/components/work/Briefing';
import { AttachButton, AttachmentList, savedTaskImages, useAttachments } from '@/components/work/Attachments';
import { WorkspacePicker, useDesktopWorkspace } from '@/components/DesktopWorkspace';
import { ArrowLeft, ArrowUp, ArrowUpRight, ChevronDown, Search, SlidersHorizontal, GitBranch, Shield, ShieldAlert, Bookmark, WandSparkles } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { api, Link, navigate, preference, savePreference, terminal, useWorkspace } from '@/lib/workspace';
import { boardView } from '@/lib/board.mjs';
import { desktopBrief } from '../../src/briefing.mjs';
import { SavedElsewhere } from '@/components/work/SavedElsewhere';
import { useSavedElsewhere } from '@/lib/saved-elsewhere';
import { sentWork } from '../../src/chat-projects.mjs';
import { WidgetGrid } from '@/components/widgets/WidgetGrid';
import { DiskAlert, useLowDisk } from '@/components/work/DiskAlert';
import { ComposerTips } from '@/components/work/ComposerTips';
import { CommandTextarea } from '@/components/CommandTextarea';
import { ForgetCard } from '@/components/brain/ForgetCard';
import { chatCommands, parseCommand } from '@/lib/commands.mjs';
import { widgetCommand } from '../../src/widget-layout.mjs';
import { useReducedMotionConfig } from 'motion/react';
import { DeviceNote, DevicePicker } from '@/components/devices/DevicePicker';
import { awayItem, useDevices, usualDevice } from '@/lib/devices';
import { MissingRemotes } from '@/components/starters/MissingRemotes';
import { openStarter } from '@/lib/starters';
import { onCompose, useHomeWidgets } from '@/lib/widgets';
const starterPrefix = 'new:';
const commandsFor = (reply, mode) => mode === 'search' ? [] : reply ? chatCommands(reply) : ['todo', 'widget', ...(mode === 'auto' ? ['workflow'] : []), 'forget'];
const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));
function Composer({ state, workspace, taskRef, children, quiet }) {
  const workspaceId = workspace.scope?.id;
  const { afterDispatch } = usePreferences();
  const [workflow, composeWorkflow] = useState(null);
  const [connectionId, setConnection] = useState();
  const draftKey = workspaceId ? 'desk.draft.' + workspaceId : 'desk.draft';
  const [input, write] = useState(() => preference(draftKey));
  const savedModel = usePreference('composer.model');
  const devices = useDevices(), { away } = devices;
  const [chosen, project] = useState(() => { const asked = new URLSearchParams(location.search).get('repository'); return state.projects.some(p => p.id === asked) || awayItem(away, asked) ? asked : 'auto'; }),
    [mode, setMode] = useState('auto'),
    [access, setAccess] = useState(''),
    [model, setModel] = useState(() => savedModel?.model ? savedModel : null);
  const placedAway = awayItem(away, chosen), projectId = placedAway?.id ?? chosen;
  const pendingModel = useRef(null);
  const [device, setDevice] = useState(''), server = devices.usable.find(item => item.origin === device), placed = useRef(false);
  const chooseDevice = value => { placed.current = true; setDevice(value); setModel(value ? null : savedModel?.model ? savedModel : null); fail(''); }, usual = usualDevice(devices, projectId);
  useEffect(() => { if (usual && !placed.current) chooseDevice(usual); }, [usual]);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [topic, setReply] = useState(null);
  const current = topic && state.runs.find(row => row.id === topic.id);
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!current || current.kind !== 'answer' || !terminal.has(current.status)) return;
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
  const [speechError, setSpeechError] = useState('');
  const attachments = useAttachments(draftKey, fail);
  const selected = state.projects.find((p) => p.id === projectId);
  const effectiveAccess = access || (['worktrees', 'full'].includes(selected?.access) ? selected.access : state.accessMode);
  const elevated = effectiveAccess === 'full' && !['answer', 'search'].includes(mode);
  const models = (server ? server.models : state.modelCatalog?.models) ?? [];
  const learned = state.modelSuggestions?.[projectId];
  const fallback = learned?.mode === 'auto' ? learned : state.modelDefault;
  const effectiveModel = model ?? (server ? null : fallback);
  const displayModel = models.find(m => modelKey(m) === modelKey(effectiveModel))?.displayName || effectiveModel?.model;
  const source = learned?.mode === 'auto' ? 'Repository preference' : fallback?.source === 'tier' ? 'First tier' : 'Provider default';
  const origin = !model ? source : model === savedModel ? 'Composer default' : 'Selected here';
  const details = [origin, effectiveModel?.provider && providerName(effectiveModel.provider), displayModel, effectiveModel?.effort].filter(Boolean).join(' · ');
  function edit(value) {
    write(value);
    setConnection(undefined);
    savePreference(draftKey, value);
    ask(null);
    show(null);
    fail('');
    setSpeechError('');
  }
  const draftWith = useEffectEvent(text => {
    edit([input.trimEnd(), text].filter(Boolean).join('\n'));
    requestAnimationFrame(() => { const field = taskRef.current; field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); });
  });
  useEffect(() => onCompose(text => draftWith(text)), []);
  async function send(request) {
    if (dictating || busy || waiting || attachments.documents.reading || !request.input.trim()) return;
    setBusy(true);
    fail('');
    setSpeechError('');
    ask(null);
    show(null);
    try {
      if (request.kind === 'save') {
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
      if (server && !reply) {
        const sent = await api('/api/devices/chats', { origin: device, input: request.input, kind: mode === 'search' ? 'auto' : mode, projectId: request.projectId, workspaceId, access: request.access, execution: request.execution, ...attachments.payload() });
        edit('');
        attachments.clear();
        refresh();
        navigate('/shared/' + sent.chat);
        return;
      }
      let next;
      const lookup = { input: request.input, projectId: request.projectId, workspaceId, connectionId: request.connectionId };
      const check = reply && state.chatActions && !attachments.any;
      const preview = check ? await previewAction(lookup) : null;
      if (reply && (!preview || preview.matched === false)) {
        await pendingModel.current?.();
        next = await api('/api/runs/' + reply.id + '/followup', { input: request.input, ...attachments.payload() });
      } else {
        const result = preview ?? await api('/api/director/messages', { ...request, workspaceId, ...attachments.payload() });
        if (result.confirm) {
          ask({ kind: result.confirm, request });
          return;
        }
        if (result.message) {
          edit('');
          show(result.preview ? { ...result, lookup } : result);
          refresh();
          return;
        }
        next = result;
      }
      edit('');
      attachments.clear();
      if (afterDispatch === 'open' && taskRef.current?.isConnected) {
        navigate('/chat/' + next.id);
        return;
      }
      if (!reply && next.kind === 'change') show({ message: 'Task submitted.', rows: [{ id: next.id, title: request.input.split('\n')[0].slice(0, 96), state: 'Open chat' }] });
      else setReply({ id: next.id, title: request.input });
      refresh();
    } catch (e) {
      if (e.question) ask({ ...e.question, request });
      else fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function findMemory(text) {
    if (!text) return navigate('/brain');
    setBusy(true);
    try {
      const { matches } = await api('/api/brain/forget', { text, ...(selected && { projectId: selected.id }) });
      show({ forget: { query: text, matches } });
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  function runCommand({ name, text }) {
    if (name === 'forget') return findMemory(text);
    if (!text) return fail('Describe the task after /todo.');
    send({ input: text, kind: 'save', projectId, connectionId, execution: model ?? 'auto' });
  }
  function submit(e) {
    e.preventDefault();
    const command = mode === 'search' || question ? null : parseCommand(input);
    if (command) return busy || dictating ? undefined : runCommand(command);
    if (!question && !reply && mode === 'auto' && !busy && !dictating) {
      const text = workflowRequest(input);
      if (text !== null) return composeWorkflow({ text });
    }
    if (/^\s*\/widget\s*$/i.test(input)) return fail('Describe the widget after /widget.');
    if (!question)
      send({
        input,
        projectId, connectionId,
        kind: widgetCommand(input) ? 'auto' : mode,
        execution: model ?? 'auto',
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
  const result = response || topic;
  const calm = useReducedMotionConfig(), tips = !calm && !input && !reply && mode !== 'search';
  return <>
    {workflow && <WorkflowEditor workspace={workspace} initial={workflow} close={() => composeWorkflow(null)}
      saved={policy => {
        composeWorkflow(null);
        edit('');
        show({ message: 'Workflow saved. It will stay paused until you resume it.', workflow: policy.workspaceId });
      }}/>}
    {!result && children}
    {topic && <article className="desk-reply" aria-live="polite">
      <div className="desk-title"><strong>dispatch</strong>
        <button type="button" disabled={busy} onClick={() => { setReply(null); setAnswer(null); ask(null); }}>New topic</button>
      </div>
      <blockquote>{topic.title}</blockquote>
      {waiting ? <p role="status">Working on it…</p> : <AgentText>{(answer?.id === current.id && answer.answer) || current.question || current.excerpt || current.reason || state.labels[current.status]}</AgentText>}
      <div className="reply-links">
        <Link href={'/chat/' + topic.id}>Open chat <ArrowUpRight size={14}/></Link>
      </div>
    </article>}
    {response?.forget ? <ForgetCard query={response.forget.query} matches={response.forget.matches} projects={state.projects} onDone={() => edit('')}/> : response?.preview ? <ActionPreview result={response} lookup={response.lookup} dismiss={() => show(null)}/> : response && (
        <section className="desk-question" aria-live="polite">
          <div className="desk-title"><p>{response.message}</p><button type="button" onClick={() => show(null)}>Dismiss</button></div>
          {response.workflow && <Link href="/workflows" onClick={() => {
            if (workspace.scope && response.workflow !== workspace.scope.id) workspace.choose(response.workflow === 'all' ? '' : response.workflow);
          }}>View workflows <ArrowUpRight size={14}/></Link>}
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
                    project('auto');
                    setConnection(r.connectionId);
                    setMode('auto');
                    setAccess('');
                    setModel(null);
                  }}
                >
                  Use ticket
                </button>
              </div>
            ),
          )}
        </section>
      )}
    <form className="desk-compose" onSubmit={submit}>
      <div className="composer-ask" data-tips={tips || undefined}>
      <CommandTextarea
        commands={commandsFor(reply, mode)}
        rows={2}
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
              : 'What should I handle?'
        }
        value={input}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.repeat) submit(e);
        }}
      />
      {tips && <ComposerTips/>}
      </div>
      <AttachmentList attachments={attachments} busy={busy}/>
      <div className="desk-tools desk-actions">
        {mode !== 'search' && <AttachButton attachments={attachments} disabled={busy}/>}
        {reply && current && <RunModel key={current.id} run={current} disabled={busy || waiting}
          flushRef={pendingModel} onError={fail} onUpdate={refresh}/>}
        {!reply && mode !== 'search' && <DevicePicker value={device} disabled={busy} onChange={value => { if (placedAway && !placedAway.origins.includes(value)) project('auto'); chooseDevice(value); }}/>}
        {!reply && <Popover.Root open={advanced} onOpenChange={options}>
          <Popover.Trigger type="button" aria-label="Options" title={mode === 'search' ? 'Search history' : details + ' · Options'}>
            <SlidersHorizontal size={16}/>
            <span className="composer-model-name">{mode === 'auto' ? displayModel || (server ? 'Default model' : 'Options') : mode === 'search' ? 'Search' : mode === 'answer' ? 'Read only' : 'Delegate'}</span>
            <ChevronDown size={13}/>
          </Popover.Trigger>
          <Popover.Portal><Popover.Content side="top" align="start" collisionPadding={10} sideOffset={10}
            className="desk composer-options" aria-label="Request options">
          {!workspace.scope && state.projects.length > 0 && <WorkspacePicker workspace={workspace}/>}
          <Select
            icon={WandSparkles} aria-label="Action" title="Action"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              ask(null);
              show(null);
            }}
          >
            <option value="auto">Detect action</option>
            <option value="answer">Ask · read only</option>
            <option value="change">Delegate</option>
            <option value="search">Search history</option>
          </Select>
          {mode !== 'search' && (
            <>
              <SearchSelect searchLabel="Find repository" icon={GitBranch} title="Repository"
                aria-label="Repository"
                value={projectId}
                onChange={(e) => {
                  if (e.target.value.startsWith(starterPrefix)) { openStarter(e.target.value.slice(starterPrefix.length)); return; }
                  setConnection(undefined);
                  project(e.target.value);
                  const next = away.find(item => item.id === e.target.value);
                  if (next && !next.origins.includes(device)) chooseDevice(next.origins[0]);
                  setAccess('');
                  ask(null);
                  show(null);
                }}
              >
                <option value="auto">No repository required</option>
                {state.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {away.map(item => <option key={item.id} value={item.id}>{item.name} · {devices.usable.find(server => server.origin === item.origins[0])?.name}</option>)}
                {(state.starters ?? []).map(({ id, label }) => <option key={id} value={starterPrefix + id}>{label}…</option>)}
              </SearchSelect>
              <ModelPicker label="Model" title={details} models={models} value={model} disabled={busy}
                defaultLabel={server ? `${server.name}’s own default` : [source, models.find(m => modelKey(m) === modelKey(fallback))?.displayName || fallback?.model || (fallback?.provider && providerName(fallback.provider))].filter(Boolean).join(' · ')}
                onChange={value => { setModel(value); ask(null); }}/>
              <small className="col-span-full px-2.5 pb-1">
                {model ? origin + '. ' : 'Auto follows saved preferences, regardless of task difficulty. '}
                <Link className="underline underline-offset-2" href="/setup/integrations#models">Model defaults</Link>
              </small>
              {mode !== 'answer' && (
                <Select
                  icon={elevated ? ShieldAlert : Shield} data-risk={elevated} title="Worker access" aria-label="Worker access"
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
          </Popover.Content></Popover.Portal>
        </Popover.Root>}
        {!reply && mode !== 'search' && <>
          {(selected ?? placedAway) && <span className="choice-note" title={(selected ?? placedAway).name}>{(selected ?? placedAway).name}</span>}
          {model && mode !== 'auto' && <span className="choice-note" title={details}>{displayModel}</span>}
          {elevated ? <span className="access-warning"><ShieldAlert size={15}/>Full access</span> :
            access && mode !== 'answer' && <span className="choice-note">{access === 'home' ? 'Home sandbox' : 'Worktrees only'}</span>}
        </>}
        {!reply && !placedAway && mode !== 'search' && input.trim() && <button type="button" disabled={busy || dictating || attachments.documents.reading}
          aria-label="Save task" title="Save task for later" onClick={() => send({ input, kind: 'save', projectId, connectionId, execution: model ?? 'auto' })}><Bookmark size={16}/></button>}
        <span className="compose-space"/>
        <Dictate disabled={busy} onBusy={listen} onError={setSpeechError} onText={text => {
          const draft = input.trimEnd() + (input.trim() ? ' ' : '') + text;
          if (draft.length > 12000) return setSpeechError('Dictation exceeds the draft limit. Shorten the draft first.');
          edit(draft);
          taskRef.current?.focus();
        }}/>
        {dictating && <small role="status">Dictating on this Mac…</small>}
        <button type="submit" aria-label={mode === 'search' ? 'Find' : 'Send'} className="desk-primary" disabled={busy || dictating || attachments.documents.reading || waiting || !input.trim() || Boolean(question)}>
          {mode === 'search' ? <Search size={15} /> : <ArrowUp size={15} />}
        </button>
      </div>
      {question && (
        <section className="desk-question" role="group" aria-label="dispatch question">
          <p>
            {question.text ||
              (question.kind === 'clarify'
                ? 'Should I investigate or make changes?'
                : question.kind === 'pause'
                  ? 'Pause all workflows, including webhooks? Work already started will continue.'
                  : 'Resume all workflows? Active workflows may start agents. Publishing requires a separate action.')}
          </p>
          <div className="desk-tools">
            {question.kind === 'connection' && question.candidates.map(c => (
              <button type="button" key={c.id} onClick={() => choose({ connectionId: c.id })}>{c.name}</button>
            ))}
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
      {!reply && mode !== 'search' && <DeviceNote value={device} projects={projectId ? [projectId] : []} remotes={placedAway && [placedAway.remote].filter(Boolean)}/>}
      {!reply && mode !== 'search' && <MissingRemotes only={[projectId, placedAway?.made]}/>}
      <Problem>{speechError}</Problem>
      {error && (
        <p role="alert">
          {error} <Link href="/setup/integrations">Integrations</Link>
        </p>
      )}
    </form>
    {quiet && <AllWork/>}
  </>;
}

function WorkList({ state, view, attention, taskRef }) {
  const [editing, edit] = useState(null), [filter, choose] = useState('');
  const focus = new URLSearchParams(location.search).get('task'), elsewhere = useSavedElsewhere();
  const onlyElsewhere = !state.runs.length && !state.tasks.length && elsewhere.some(device => device.tasks.length);
  const keys = attention ? new Set(desktopBrief(view).decisions.map(entry => entry.key)) : null;
  return <div className="desk-body">
    <Link href="/" className="back-link"><ArrowLeft size={14}/>Back to Home</Link>
    <div className="desk-title">
      <h1>{attention ? 'Needs attention' : 'All work'}</h1>
      {attention ? <AllWork/> : <Select aria-label="Filter work" value={filter} onChange={event => choose(event.target.value)}>
        <option value="">All statuses</option>
        {Object.entries({ decision: 'Needs decision', active: 'Active', queued: 'Queued', reviewing: 'Reviewing',
          review: 'Ready for review', awaiting: 'Awaiting review', todo: 'Saved', completed: 'Completed', archived: 'Archived' })
          .map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </Select>}
    </div>
    {editing && <EditComposer key={editing.id} target={editing} taskRef={taskRef} onDone={() => edit(null)}/>}
    <section id="tasks">
      {!attention && !focus && ['', 'todo'].includes(filter) && <SavedElsewhere devices={elsewhere}/>}
      {!onlyElsewhere && <TaskBoard runs={state.runs} tasks={state.tasks} board={state.board} onEdit={edit} filter={filter}
        focus={focus} attention={keys}/>}
    </section>
  </div>;
}

export function Home() {
  const workspace = useDesktopWorkspace(), { state, scope } = workspace;
  const { connected } = useWorkspace(), view = boardView(state), brief = desktopBrief(view);
  const [route, change] = useState(() => location.search + location.hash);
  const [chat, restart] = useState(0);
  const board = ['#tasks', '#attention'].includes(location.hash);
  const taskRef = useRef(null), widgets = useHomeWidgets(), lowDisk = useLowDisk(usePreferences().alerts.storage);
  useEffect(() => {
    const reveal = () => change(location.search + location.hash);
    const focus = event => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.target.closest('input, textarea, select, [role="application"], [contenteditable]')) return;
      event.preventDefault();
      taskRef.current?.focus();
    };
    const fresh = () => restart(count => count + 1);
    window.addEventListener('dispatch-new-chat', fresh);
    window.addEventListener('popstate', reveal);
    window.addEventListener('hashchange', reveal);
    window.addEventListener('keydown', focus);
    return () => {
      window.removeEventListener('dispatch-new-chat', fresh);
      window.removeEventListener('popstate', reveal);
      window.removeEventListener('hashchange', reveal);
      window.removeEventListener('keydown', focus);
    };
  }, []);
  return <main className="desk home">
    {(scope || board) && <div className="desk-tools home-scope"><WorkspacePicker workspace={workspace}/></div>}
    {board ? <WorkList key={route + scope?.id} state={state} view={view} attention={location.hash === '#attention'} taskRef={taskRef}/> :
      <div className="home-center" data-widgets={widgets.length > 0 || undefined}>
        <DiskAlert disk={lowDisk}/>
        <Composer key={`${scope?.id ?? 'all'}:${chat}`} state={state} workspace={workspace} taskRef={taskRef} quiet={!brief.decisions.length && !widgets.length}>
          <Briefing brief={brief} connected={connected} listed={widgets.some(item => item.id === 'needs')} elsewhere={sentWork(state.devices?.chats).asking.length}/>
        </Composer>
        <WidgetGrid items={widgets} state={state} view={view} brief={brief}>{widgets.length > 0 && <AllWork/>}</WidgetGrid>
      </div>}
  </main>;
}
