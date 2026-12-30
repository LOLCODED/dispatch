import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Screen } from '@/components/TerminalScreen';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { refresh } from '@/lib/devices';
import { terminalLink } from '@/lib/terminal-links.mjs';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';

// The same steps on this device or, through its address here, on one that this device manages.
export const stepsAt = at => ({
  agent: { source: `${at}/api/providers/setup`, steps: {
    install: agent => api(`${at}/api/providers/install`, { id: agent.id }),
    signOut: agent => api(`${at}/api/providers/signout`, { id: agent.id }),
    login: agent => api(`${at}/api/terminals`, { profile: agent.id, access: 'standard', login: true }),
    turnOn: agent => api(`${at}/api/providers`, { id: agent.id, enabled: true }),
  } },
  connection: { source: `${at}/api/connectors/setup`, steps: {
    install: ({ id }) => api(`${at}/api/connectors/setup`, { id, step: 'install' }),
    login: ({ id }) => api(`${at}/api/connectors/setup`, { id, step: 'login' }),
    turnOn: ({ id }) => api(`${at}/api/connectors`, { id, enabled: true }),
  } },
});
export const { agent: { steps: agentSteps }, connection: { steps: connectionSteps } } = stepsAt('');

function useAgentWork({ agent, at, first, steps, onChange }) {
  const { state } = useWorkspace(), { busy, error, perform } = useAction();
  const [step, setStep] = useState(first), [session, setSession] = useState(null), [ended, setEnded] = useState(null), closeTerminal = id => api(`${at}/api/terminals/${id}`, { close: true });
  const started = useRef(false), wasMissing = useRef(agent.state === 'missing');
  const live = session && (at ? { ...session, at, ...(ended && { status: 'exited', ...ended }) } : state.sessions?.find(item => item.id === session.id) ?? session), exited = live?.status === 'exited';
  const start = next => perform(async () => {
    if (session) await closeTerminal(session.id).catch(() => {});
    setStep(next); setSession(null); setEnded(null);
    setSession(await steps[next](agent));
    refresh();
  });
  const finish = () => perform(async () => {
    if (step === 'install' && wasMissing.current) await steps.turnOn(agent);
    await closeTerminal(session.id);
    await onChange();
    setSession(null); setStep('done');
  });
  useEffect(() => { if (exited && live.exitCode === 0) finish(); }, [exited]);
  useEffect(() => { if (first === 'login' && !started.current) { started.current = true; start('login'); } }, []);
  const stop = () => { if (session) closeTerminal(session.id).then(refresh, () => {}); };
  return { step, live, failed: exited && live.exitCode !== 0, busy, error, start, stop, setEnded };
}

function Review({ agent, place }) {
  const own = agent.tool ? `downloads ${agent.tool} from its publisher and installs it` : `runs ${agent.name}’s own installer`;
  const guide = <p><a className="underline underline-offset-2" href={agent.guide} target="_blank" rel="noreferrer">{agent.name}’s instructions</a></p>;
  if (!agent.command) return <><p>There is no installer for this system here. Follow its own instructions.</p>{guide}</>;
  return <><div className="device-form"><p>This {own} on {place}, as your user and without administrator rights. It writes to <code>{agent.folder}</code>.</p><pre className="install-command">{agent.command}</pre></div>{guide}</>;
}

function SignInHelp({ link, help = 'Sign in on the page, then come back. If it gives you a code, paste it below and press Enter.' }) {
  if (!link) return <p className="muted" role="status">Waiting for the sign-in page…</p>;
  return <div className="agent-sign-in"><p>{help}</p>
    <Button asChild size="sm"><a href={link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true"/>Open {new URL(link).host}</a></Button></div>;
}

function Outcome({ agent, place }) {
  if (['ready', 'native'].includes(agent.state)) return <p role="status">{agent.name} is ready on {place}.</p>;
  if (agent.state === 'login') return <p role="status">{agent.name} is installed. Sign in to use it on {place}.</p>;
  return <p role="status">{agent.name} is installed{agent.state === 'connect' ? ', but turned off' : ''}.</p>;
}

// Installing and signing in stay in one window, in a terminal the owner watches.
export function AgentWork({ agent, at = '', place, first, steps = agentSteps, onChange, onClose }) {
  const { step, live, failed, busy, error, start, stop, setEnded } = useAgentWork({ agent, at, first, steps, onChange });
  const [link, setLink] = useState(null), signIn = step === 'login';
  const close = () => { stop(); onClose(); }, needsSignIn = step === 'done' && agent.state === 'login';
  const again = failed || (error && !live && step !== 'done');
  const title = step === 'done' ? agent.name : signIn ? `Sign in to ${agent.name}` : `${step === 'install' && agent.state !== 'missing' ? 'Update' : 'Install'} ${agent.name}`;
  const footer = <>
    <Button variant="ghost" onClick={close}>{step === 'done' ? (needsSignIn ? 'Later' : 'Done') : live && !failed ? 'Stop' : 'Cancel'}</Button>
    {step === 'review' && agent.command && <Button disabled={busy} onClick={() => start('install')}>{agent.state === 'missing' ? 'Install' : 'Update'}</Button>}
    {again && step !== 'review' && <Button disabled={busy} onClick={() => { setLink(null); start(step); }}>Try again</Button>}
    {needsSignIn && <Button disabled={busy} onClick={() => { setLink(null); start('login'); }}>Sign in</Button>}
  </>;
  return <Modal title={title} size={live ? 'large' : 'medium'} persistent={Boolean(live)} onClose={close} footer={footer}>
    {step === 'review' && <Review agent={agent} place={place}/>}
    {live && signIn && !failed && <SignInHelp link={link} help={agent.signInHelp ?? undefined}/>}
    {live && <div className="agent-terminal" data-focused="true"><Screen key={live.id} session={live} easyPaste onExit={setEnded} onFrame={signIn ? frame => setLink(terminalLink(frame)) : undefined}/></div>}
    {!live && ['install', 'login'].includes(step) && !error && <p className="muted" role="status">Starting…</p>}
    {step === 'done' && <Outcome agent={agent} place={place}/>}
    <Problem>{error}</Problem>
  </Modal>;
}
