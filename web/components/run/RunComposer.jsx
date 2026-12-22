import { TicketPreview } from '@/components/TicketPreview';
import { isTicketMove } from '../../../src/ticket-move.mjs';
import { Dictate } from '@/components/Dictate';
import { useId, useState } from 'react';
import { ArrowUpRight, Eraser, ListPlus, Square } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { RunModel } from '@/components/run/RunModel';
import { CommandTextarea } from '@/components/CommandTextarea';
import { referenceType } from '@/components/run/Artifacts';
import { useAction } from '@/lib/use-action';
import { api, navigate, terminal } from '@/lib/workspace';
import { acceptSuggestion, suggestedReply } from '@/lib/suggestion.mjs';
import { ForgetCard } from '@/components/brain/ForgetCard';
import { parseCommand } from '@/lib/commands.mjs';
import { useWorkspace } from '@/lib/workspace';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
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

const placeholders = {
  followup: 'Add a detail, answer a question, or ask for a change…',
  interrupt: 'Redirect the agent — sending stops this turn and continues with your note…',
  starting: 'Draft your next instruction — you can interrupt once the agent session starts…',
  unavailable: 'Draft your next instruction — reference diff lines or drop screenshots here…',
  handoff: 'Chat reopens when the landing or pull request finishes.',
};

function SubmitButton({ mode, command, question, disabled }) {
  const [label, icon] = command?.name === 'todo' ? ['Save task to Todo', ListPlus] : command ? ['Forget', Eraser] : mode === 'interrupt' ? ['Interrupt', Square] : [question ? 'Answer' : 'Continue', ArrowUpRight];
  return <IconButton type="submit" variant="default" label={label} icon={icon} disabled={disabled}/>;
}

export function RunComposer({ run, question, draft, setDraft, composerRef, onUpdate, onContinue }) {
  const field = useId(), hint = field + '-hint';
  const [dictating, listen] = useState(false);
  const [forget, setForget] = useState(null), [savedTask, setSavedTask] = useState('');
  const { state } = useWorkspace(), { keybinds } = usePreferences(), command = question ? null : parseCommand(draft);
  const { busy, error, setError, perform, question: choice, setQuestion } = useAction(), drop = useReferenceDrop(setDraft);
  const attachments = useAttachments(`run:${run.id}`, setError), reading = attachments.documents.reading;
  const mode = composerMode(run), locked = mode === 'handoff', canSend = mode === 'followup' || mode === 'interrupt', suggestion = mode === 'followup' && !(state.desktop && run.kind === 'answer') ? suggestedReply(run) : null;
  const conversation = state.desktop && run.kind === 'answer' && mode === 'followup';
  const [preview, setPreview] = useState(null), [lookup, setLookup] = useState('');
  const canPreview = state.desktop && run.director && conversation && !question;
  const readBoard = (input, connectionId) => api('/api/director/messages', {
    kind: 'previewMove', input, connectionId, workspaceId: run.scope?.id,
    projectId: run.repositorySelection?.mode === 'manual' ? run.projectId : 'auto',
  });
  const checkBoard = (input, connectionId) => perform(async () => {
    setQuestion(null);
    setPreview(null);
    setLookup(input);
    const result = await readBoard(input, connectionId);
    if (input === draft) setDraft('');
    setPreview(result);
  });
  const submit = event => {
    event.preventDefault();
    if (locked || dictating) return;
    if (command?.name === 'todo') { perform(async () => { if (!command.text) throw new Error('Describe the task after /todo.'); const task = await api('/api/tasks', { projectId: run.projectId, input: command.text, sourceRunId: run.id, ...savedTaskImages(attachments) }); setDraft(''); attachments.clear(); setSavedTask(task.title); window.dispatchEvent(new Event('dispatch-refresh')); }); return; }
    if (command) { if (!command.text) { navigate('/brain'); return; } perform(async () => { const result = await api('/api/brain/forget', { text: command.text, projectId: run.projectId }); setForget({ query: command.text, matches: result.matches }); }); return; }
    if (!canSend || !draft.trim() || reading) return;
    if (canPreview && !attachments.any && isTicketMove(draft)) return checkBoard(draft);
    perform(async () => {
      const next = await api(`/api/runs/${run.id}/${mode === 'interrupt' ? 'interrupt' : 'followup'}`, { input: draft, ...attachments.payload() });
      setDraft('');
      attachments.clear();
      onUpdate(next);
      if (onContinue) onContinue(next.id);
      else navigate(`/runs/${next.id}`);
    });
  };
  const keys = event => { submitOnShortcut(event, keybinds.send); acceptSuggestion(event, suggestion, draft, setDraft); };
  const change = event => { setDraft(event.target.value); setSavedTask(''); };
  return <>
    {preview && <TicketPreview result={preview} dismiss={() => setPreview(null)}
      onRecheck={connectionId => readBoard(lookup, connectionId)}/>}
    <form onSubmit={submit} onPaste={attachments.pasted.paste} className={`composer run-composer ${drop.over ? 'is-drop-target' : ''}`} {...drop.handlers}>
    <label className="sr-only" htmlFor={field}>{question ? 'Your answer' : 'Continue this ticket'}</label>
    <CommandTextarea ref={composerRef} id={field} value={draft} accent={!question} onChange={change} onKeyDown={keys} placeholder={conversation ? 'Reply to Dispatch…' : suggestion ?? placeholders[mode]} aria-describedby={suggestion ? hint : undefined} maxLength={12000} rows={2} disabled={locked}/>
    <AttachmentList attachments={attachments} busy={busy}/>
    {forget && <ForgetCard query={forget.query} matches={forget.matches} projects={state.projects} onDone={() => { setForget(null); setDraft(''); }}/>}
    {choice?.kind === 'connection' && <div className="composer-actions">{choice.candidates.map(item =>
      <button type="button" key={item.id} disabled={busy} onClick={() => checkBoard(lookup, item.id)}>{item.name}</button>)}</div>}
    <div className="composer-bar">
      <div className="composer-pickers">{conversation ? <small className="muted">{preview ? 'Read-only agent' : 'Read only'}</small> : run.kind !== 'landing' && <RunModel run={run} disabled={busy || locked} onUpdate={onUpdate} onError={setError}/>}</div>
      <div className="composer-actions">
        {canPreview && !preview && !draft && !choice && isTicketMove(run.input) &&
          <button type="button" className="check-board" disabled={busy} onClick={() => checkBoard(run.input)}>{busy ? 'Checking…' : 'Check board'}</button>}
        {suggestion && !question && !draft.trim() && <small id={hint} className="suggestion-hint"><kbd>Tab</kbd> to use</small>}
        {state.desktop && <Dictate disabled={busy || locked} onBusy={listen} onError={setError} onText={text => {
          const next = draft.trimEnd() + (draft.trim() ? ' ' : '') + text;
          if (next.length > 12000) return setError('Shorten your draft before dictating.');
          setDraft(next);
          composerRef.current?.focus();
        }}/>}
        {!command && <AttachButton attachments={attachments} disabled={busy || locked}/>}
        <SubmitButton mode={mode} command={command} question={question} disabled={busy || dictating || locked || (command ? command.name === 'todo' && !command.text : !canSend || !draft.trim() || reading)}/>
      </div>
    </div>
    {savedTask && <p className="muted" role="status">Saved to Todo: {savedTask}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </form></>;
}
