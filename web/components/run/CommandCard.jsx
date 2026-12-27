import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Lock, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CommandOutput, CommandShell } from '@/components/ui/command-shell';
import { Problem } from '@/components/ui/notice';
import { Screen } from '@/components/TerminalScreen';
import { AgentText } from '@/components/AgentText';
import { api } from '@/lib/workspace';
import { useAction } from '@/lib/use-action';
import { useFirstSight } from '@/lib/first-sight';
import { useTyped } from '@/lib/use-typed';
import { commandOutcome, firstSentence } from '@/lib/command-outcome.mjs';
import './work-log.css';
import { promptIn } from '../../../src/terminal-prompt.mjs';

const lineHeight = 19, rowLimits = { least: 3, most: 18, more: 4 };
const Reason = ({ children }) => <AgentText results={false}>{children}</AgentText>;

function Password({ terminalId, onProblem }) {
  const [value, setValue] = useState('');
  const send = async event => {
    event.preventDefault(); setValue('');
    try { await api(`/api/terminals/${terminalId}`, { input: `${value}\r` }); } catch (error) { onProblem(error.message); }
  };
  return <form className="command-secret" onSubmit={send}><label htmlFor={`secret-${terminalId}`}>Password</label>
    <input id={`secret-${terminalId}`} type="password" autoFocus autoComplete="off" spellCheck={false} value={value} onChange={event => setValue(event.target.value)}/></form>;
}

// Grows with what the command says. It never shrinks: a terminal that gets fewer rows loses lines.
function LiveShell({ command, onStop, stopping }) {
  const [rows, setRows] = useState(rowLimits.least), [frame, setFrame] = useState(null), [problem, setProblem] = useState(''), screen = useRef(null);
  const show = next => { setFrame(next); if (Math.max(next.cursor[0], next.spans.at(-1)?.[0] ?? 0) >= rows - 1) setRows(current => Math.min(rowLimits.most, current + rowLimits.more)); };
  const secret = frame?.secret === true, asks = !secret && Boolean(frame) && promptIn(frame.spans);
  useEffect(() => { if (frame && !secret) screen.current.querySelector('.desk-screen').focus({ preventScroll: true }); }, [secret, Boolean(frame)]);
  const state = secret ? <><Lock aria-hidden="true" color="var(--attention)"/><span className="grow">Only this shell gets it, never the agent. Press Enter to go on.</span></>
    : <><span className="command-spin" aria-hidden="true"/><span className="grow">{stopping ? 'Stopping' : asks ? 'It is waiting for your answer' : 'Running'}</span></>;
  return <CommandShell aria-label="Command running" command={command.text} place={command.place} footer={<>{state}<Button type="button" size="sm" variant="ghost" disabled={stopping} onClick={onStop}>Stop</Button></>}>
    <div ref={screen} className="command-screen" style={{ height: rows * lineHeight }}><Screen session={{ id: command.terminalId, profile: 'command', status: 'running' }} onFrame={show} easyPaste/></div>
    {secret && <Password terminalId={command.terminalId} onProblem={setProblem}/>}
    <Problem>{problem}</Problem>
  </CommandShell>;
}

function Offer({ command, choices: [self, decline], fresh, busy, onRun, onSay }) {
  const { typed, done } = useTyped(command.text, fresh);
  return <CommandShell aria-label="Command for you to run" command={command.text} typed={typed} place={command.place} data-typing={!done || undefined} footer={<>
    <Button type="button" size="sm" disabled={busy} onClick={onRun}><Play aria-hidden="true"/>Run here</Button>
    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onSay(self.label)}>{self.label}</Button><span className="grow"/>
    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onSay(decline.label)}>{decline.label}</Button></>}/>;
}

// Shown only when something in the output looked like a secret.
const Review = ({ command, busy, onSend, agent }) => <CommandShell aria-label="Check the output" command={command.text} place={command.place} footer={<>
  <Lock aria-hidden="true" color="var(--attention)"/><span className="grow">This looked like it held a secret. {agent} would get what you see here.</span>
  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onSend(false)}>Keep it to myself</Button><Button type="button" size="sm" disabled={busy} onClick={() => onSend(true)}>Send this</Button></>}>
  <CommandOutput>{command.output}</CommandOutput></CommandShell>;

export function CommandCard({ run, request, agent }) {
  const { command } = request, { busy, error, perform } = useAction(), fresh = useFirstSight(request.id, request.createdAt);
  const act = (action, more) => perform(() => api(`/api/runs/${run.id}/command`, { requestId: request.id, action, ...more }));
  const say = answer => perform(() => api(`/api/runs/${run.id}/respond`, { requestId: request.id, answers: { command: answer } }));
  return <div className="command-turn">
    <Reason>{command.reason}</Reason>
    {command.state === 'waiting' && <Offer command={command} choices={request.questions[0].options} fresh={fresh} busy={busy} onRun={() => act('run')} onSay={say}/>}
    {command.state === 'running' && <LiveShell command={command} stopping={command.stopped === true || busy} onStop={() => act('stop')}/>}
    {command.state === 'review' && <Review command={command} busy={busy} agent={agent} onSend={output => act('send', { output })}/>}
    <Problem>{error}</Problem>
  </div>;
}

// One that went wrong stays open. The rest fold to a line that says what ran and how it went.
export function CommandRecord({ request, agent }) {
  const { command } = request, [tone, label] = commandOutcome(command, request.status), [open, setOpen] = useState(tone === 'bad'), Mark = tone === 'good' ? Check : X;
  return <section className="command-turn work-log" aria-label={`Command · ${label}`}>
    <Button variant="ghost" className="work-line" aria-expanded={open} title={open ? 'Hide this command' : 'Show this command and what it said'} onClick={() => setOpen(!open)}>
      <Mark className="drawn" aria-hidden="true" data-tone={tone}/><span>{firstSentence(command.reason) || command.text}</span><small>{label}</small><ChevronRight aria-hidden="true"/></Button>
    {open && <><Reason>{command.reason}</Reason>
      <CommandShell aria-label="What ran" command={command.text} place={command.place} footer={request.status === 'answered' && <small>{agent} was told{command.withheld ? ', without the output' : ''}</small>}>
        {command.output && <CommandOutput data-failed={tone === 'bad' || undefined}>{command.output}</CommandOutput>}
      </CommandShell></>}
  </section>;
}
