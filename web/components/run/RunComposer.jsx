import { Problem } from '@/components/ui/notice';
import { ActionPreview, previewAction } from '@/components/ActionPreview';
import { Dictate } from '@/components/Dictate';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Eraser, ListChecks, ListPlus, Pause, Square } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { RunModel } from '@/components/run/RunModel';
import { AccessMenu } from '@/components/AccessMenu';
import { chatAccessDefault, makeAccessDefault } from '@/lib/access';
import { AfkToggle } from '@/components/AfkToggle';
import { CommandTextarea } from '@/components/CommandTextarea';
import { referenceType } from '@/components/run/Artifacts';
import { useAction } from '@/lib/use-action';
import { api, navigate, terminal } from '@/lib/workspace';
import { openYours } from '../../../src/remaining.mjs';
import { acceptSuggestion, suggestedReply } from '@/lib/suggestion.mjs';
import { ForgetCard } from '@/components/brain/ForgetCard';
import { DeviceNote, DevicePicker } from '@/components/devices/DevicePicker';
import { useDevices } from '@/lib/devices';
import { chatCommands, parseCommand } from '@/lib/commands.mjs';
import { useWorkspace } from '@/lib/workspace';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
import { usePause } from '@/lib/use-pause';
import { usePreferences } from '@/lib/preferences';
import { AttachButton, AttachmentList, savedTaskImages, useAttachments } from '@/components/work/Attachments';

export const appendReference = (draft, reference) => `${draft.trimEnd()}${draft.trim() ? '\n' : ''}${reference}\n`;

function useReferenceDrop(setDraft) {
  const [over, setOver] = useState(false);
  const accepts = event => event.dataTransfer.types.includes(referenceType);
  return { over, handlers: {
    onDragOver: event => { if (!accepts(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); },
    onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false); },
    onDrop: event => { setOver(false); if (!accepts(event)) return; event.preventDefault(); setDraft(current => appendReference(current, event.dataTransfer.getData(referenceType))); },
  } };
}

export function composerMode(run) {
  if (run.handingOff) return 'handoff';
  if (terminal.has(run.status)) return run.sessionId ? 'followup' : 'unavailable';
  return run.sessionId ? 'interrupt' : 'starting';
}

const openedReadOnly = run => run.ownerAccess === false || run.ownerAccess !== true && !run.conversational;
const noCommands = [];
const placeholders = {
  followup: 'Add a detail, answer a question, or ask for a change…',
  interrupt: 'Add to what the agent is doing, or change it…',
  starting: 'Draft your next instruction — you can interrupt once the agent session starts…',
  unavailable: 'Draft your next instruction — reference diff lines or drop screenshots here…',
  yours: 'Say how it went, or ask for a change…',
  handoff: 'Chat reopens when the push, landing or pull request finishes.',
};

// AFK counts at once, so turning it on also answers a question that is open.
function TurnChoices({ run, busy, onUpdate, onContinue, onError }) {
  const { state } = useWorkspace(), afk = run.afk ?? state.afk === true;
  const change = async patch => {
    try {
      const next = await api(`/api/runs/${run.id}/turn`, patch);
      onUpdate(next);
      if (next.id !== run.id) (onContinue ?? (id => navigate(`/runs/${id}`)))(next.id);
    } catch (failure) { onError(failure.message); }
  };
  return <>
    {(run.kind === 'change' || !openedReadOnly(run)) && run.access && <AccessMenu value={run.nextAccess} usual={run.access} only={run.project?.access === 'worktrees' ? 'worktrees' : null} provider={(run.nextExecution ?? run.execution)?.provider} disabled={busy} onChange={access => change({ access })}
      standard={chatAccessDefault(state.projects?.find(project => project.id === run.projectId), state)} onDefault={mode => makeAccessDefault(mode, run.projectId).catch(failure => onError(failure.message))}/>}
    <AfkToggle on={afk} disabled={busy} onChange={on => change({ afk: on })}/>
  </>;
}

function SubmitButton({ mode, command, question, disabled }) {
  const [label, icon] = command?.name === 'todo' ? ['Save task to Todo', ListPlus] : command ? ['Forget', Eraser] : mode === 'interrupt' ? ['Interrupt', Square] : [question ? 'Answer' : 'Continue', ArrowUpRight];
  return <IconButton type="submit" variant="default" label={label} icon={icon} disabled={disabled}/>;
}

export function RunComposer({ run, question, draft, setDraft, composerRef, onUpdate, onContinue, paused = false }) {
  const pendingModel = useRef(null);
  const field = useId(), hint = field + '-hint';
  const [dictating, listen] = useState(false);
  const [forget, setForget] = useState(null), [savedTask, setSavedTask] = useState('');
  const devices = useDevices(), [device, setDevice] = useState(''), server = devices.usable.find(item => item.origin === device);
  const { state } = useWorkspace(), { keybinds } = usePreferences(), command = question ? null : parseCommand(draft);
  const { busy, error, setError, perform, question: choice, setQuestion } = useAction(), drop = useReferenceDrop(setDraft), pausing = usePause(run);
  const attachments = useAttachments(`run:${run.id}`, setError), reading = attachments.documents.reading;
  const mode = composerMode(run), locked = mode === 'handoff', canSend = mode === 'followup' || mode === 'interrupt', suggestion = mode === 'followup' && !paused && !(state.desktop && run.kind === 'answer') ? suggestedReply(run) : null;
  const movable = state.desktop && mode === 'followup' && !question;
  const conversation = state.desktop && run.kind === 'answer' && mode === 'followup';
  const [preview, setPreview] = useState(null), [lookup, setLookup] = useState(null);
  const [actionLabel, setActionLabel] = useState('');
  const canPreview = Boolean(state.chatActions && run.director && conversation && !question);
  const workspaceId = run.scope?.id, projectId = run.repositorySelection?.mode === 'manual' ? run.projectId : 'auto';
  useEffect(() => {
    setActionLabel('');
    if (!canPreview || !run.input) return;
    const controller = new AbortController();
    api('/api/director/messages', { kind: 'matchAction', input: run.input, projectId, workspaceId }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setActionLabel(result.label ?? ''); })
      .catch(() => {}); // This optional shortcut never prevents a normal reply.
    return () => controller.abort();
  }, [canPreview, run.input, projectId, workspaceId]);
  const checkAction = async (input, connectionId, followup = false) => {
    setQuestion(null);
    setPreview(null);
    const request = { input, connectionId, projectId, workspaceId };
    setLookup(request);
    const result = await previewAction(request);
    if (result.matched === false) {
      if (followup) return false;
      throw new Error('This action is no longer available.');
    }
    if (input === draft) setDraft('');
    setPreview(result);
    return true;
  };
  const submit = event => {
    event.preventDefault();
    if (locked || dictating || busy) return;
    if (command?.name === 'todo') { perform(async () => { if (!command.text) throw new Error('Describe the task after /todo.'); const task = await api('/api/tasks', { projectId: run.projectId, input: command.text, sourceRunId: run.id, ...savedTaskImages(attachments) }); setDraft(''); attachments.clear(); setSavedTask(task.title); window.dispatchEvent(new Event('dispatch-refresh')); }); return; }
    if (command) { if (!command.text) { navigate('/brain'); return; } perform(async () => { const result = await api('/api/brain/forget', { text: command.text, projectId: run.projectId }); setForget({ query: command.text, matches: result.matches }); }); return; }
    if (!canSend || !draft.trim() || reading) return;
    if (server && movable) return perform(async () => {
      const sent = await api('/api/devices/chats', { origin: device, input: draft, chat: run.id, kind: run.conversational || run.kind === 'answer' ? 'auto' : 'change', afk: run.afk, ...attachments.payload() });
      setDraft('');
      attachments.clear();
      window.dispatchEvent(new Event('dispatch-refresh'));
      navigate(`/shared/${sent.chat}`);
    });
    const typing = document.activeElement === composerRef.current;
    perform(async () => {
      if (canPreview && !attachments.any && await checkAction(draft, undefined, true)) return;
      await pendingModel.current?.();
      const next = await api(`/api/runs/${run.id}/${mode === 'interrupt' ? 'interrupt' : 'followup'}`, { input: draft, ...attachments.payload() });
      setDraft('');
      attachments.clear();
      onUpdate(next);
      if (onContinue) onContinue(next.id);
      else navigate(`/runs/${next.id}`);
      if (typing) requestAnimationFrame(() => composerRef.current?.focus());
    });
  };
  const keys = event => { submitOnShortcut(event, keybinds.send); acceptSuggestion(event, suggestion, draft, setDraft); };
  const change = event => { setDraft(event.target.value); setSavedTask(''); };
  return <>
    {preview && <ActionPreview result={preview} lookup={lookup} dismiss={() => setPreview(null)}/>}
    <form onSubmit={submit} onPaste={attachments.pasted.paste} className={`composer run-composer ${drop.over ? 'is-drop-target' : ''}`} data-afk={state.desktop && (run.afk ?? state.afk) || undefined} {...drop.handlers}>
    <label className="sr-only" htmlFor={field}>{question ? 'Your answer' : 'Continue this ticket'}</label>
    <CommandTextarea ref={composerRef} id={field} value={draft} commands={question ? noCommands : chatCommands(run)} onChange={change} onKeyDown={keys} placeholder={conversation ? 'Reply to dispatch…' : paused ? 'Or say what to do instead…' : suggestion ?? placeholders[mode === 'followup' && openYours(run) ? 'yours' : mode]} aria-describedby={suggestion ? hint : undefined} maxLength={12000} rows={2} disabled={locked}/>
    <AttachmentList attachments={attachments} busy={busy}/>
    {forget && <ForgetCard query={forget.query} matches={forget.matches} projects={state.projects} onDone={() => { setForget(null); setDraft(''); }}/>}
    {canPreview && lookup && choice?.kind === 'connection' && <div className="composer-actions">{choice.candidates.map(item =>
      <button type="button" key={item.id} disabled={busy} onClick={() => perform(() => checkAction(lookup.input, item.id))}>{item.name}</button>)}</div>}
    <div className="composer-bar">
      <div className="composer-pickers">
        {state.desktop && !question && <DevicePicker value={device} onChange={setDevice} disabled={busy} working={!movable}/>}
        {run.kind !== 'landing' && !server && <RunModel run={run} disabled={busy || locked} onUpdate={onUpdate} onError={setError} flushRef={pendingModel}/>}
        {state.desktop && run.kind !== 'landing' && !run.supersededBy && !server && <TurnChoices run={run} busy={busy || locked} onUpdate={onUpdate} onContinue={onContinue} onError={setError}/>}
        {conversation && !server && openedReadOnly(run) && <small className="muted" title="This chat was opened for questions only, so it cannot change anything.">Read only</small>}
      </div>
      <div className="composer-actions">
        {canPreview && actionLabel && !preview && !draft && !choice && !attachments.any &&
          <IconButton type="button" icon={ListChecks} label={actionLabel} disabled={busy}
            onClick={() => perform(() => checkAction(run.input))}/>}
        {suggestion && !question && !draft.trim() && <small id={hint} className="suggestion-hint"><kbd>Tab</kbd> to use</small>}
        {state.desktop && <Dictate disabled={busy || locked} onBusy={listen} onError={setError} onText={text => {
          const next = draft.trimEnd() + (draft.trim() ? ' ' : '') + text;
          if (next.length > 12000) return setError('Shorten your draft before dictating.');
          setDraft(next);
          composerRef.current?.focus();
        }}/>}
        {!command && <AttachButton attachments={attachments} disabled={busy || locked}/>}
        {pausing.available && !draft.trim() && !attachments.any ? <IconButton type="button" variant="default" label="Pause" shortcut="Escape" icon={Pause} disabled={busy || pausing.busy} onClick={pausing.pause}/> : <SubmitButton mode={mode} command={command} question={question} disabled={busy || dictating || locked || (command ? command.name === 'todo' && !command.text : !canSend || !draft.trim() || reading)}/>}
      </div>
    </div>
    {movable && <DeviceNote value={device} projects={[run.projectId, ...(run.linked ?? []).map(member => member.projectId)]}/>}
    {savedTask && <p className="muted" role="status">Saved to Todo: {savedTask}</p>}
    <Problem>{error || pausing.error}</Problem>
  </form></>;
}
