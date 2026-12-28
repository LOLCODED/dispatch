import { AuthorLogo } from '@/components/ProviderIcon';
import { useState } from 'react';
import { Square } from 'lucide-react';
import { Lightbox } from '@/components/run/Artifacts';
import { ShownList } from '@/components/run/Shown';
import { isShown, waitingIds } from '@/lib/shown.mjs';
import { AgentPulse } from '@/components/run/AgentPulse';
import { Decision } from '@/components/Decision';
import { IconButton } from '@/components/IconButton';
import { AgentText } from '@/components/AgentText';
import { plainMessage } from '../../../src/agent-message.mjs';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { lastSeen, refresh, useDevices, useHere } from '@/lib/devices';
import { providerName } from '@/lib/providers.mjs';
import { useAction } from '@/lib/use-action';
import { api, navigate } from '@/lib/workspace';

const act = (chat, action, more) => api(`/api/devices/chats/${chat.id}`, { action, ...more });

function Waiting({ chat, server, run }) {
  const { said } = useHere();
  const here = () => run(async () => { const { run: id } = await act(chat, 'move'); refresh(); navigate(`/chat/${id}`); }), cancel = <NoticeAction kind="caution" secondary onClick={() => run(() => act(chat, 'cancel'))}>Cancel</NoticeAction>;
  if (chat.state === 'stopping') return <Notice kind="note" title={`Stopping on ${chat.device}.`}>It ends as soon as {chat.device} can be reached.</Notice>;
  if (chat.uncertain) return <Notice kind="caution" title={`Waiting for an answer from ${chat.device}.`} actions={cancel}>It may already have arrived there, so it cannot move. It never runs twice.</Notice>;
  if (chat.online) return <AgentPulse agent={chat.device} activity={`Sending to ${chat.device}.`}/>;
  return <Notice kind="caution" title={`Waiting for ${chat.device}.`} actions={<><NoticeAction kind="caution" onClick={here}>Run on {said}</NoticeAction>{cancel}</>}>
    {lastSeen(server?.seen)}. This starts by itself once it is back.</Notice>;
}

function Blocked({ chat, run }) {
  const { blocked, phase } = chat.progress, stop = <NoticeAction kind="decision" secondary onClick={() => run(() => act(chat, 'stop'))}>Cancel</NoticeAction>;
  if (phase === 'cloning') return <AgentPulse agent={chat.device} activity={`Cloning ${blocked.name} on ${chat.device}.`}/>;
  if (blocked.reason === 'choose') return <Notice kind="decision" title={blocked.message} actions={<>{blocked.options.map(({ value, label }) => <NoticeAction key={value} kind="decision" secondary onClick={() => run(() => act(chat, 'choose', { value }))}>{label}</NoticeAction>)}{stop}</>}/>;
  return <Notice kind="decision" title={`${blocked.name} is not on ${chat.device} yet.`} actions={<>{blocked.clone && <NoticeAction kind="decision" onClick={() => run(() => act(chat, 'clone'))}>{blocked.problem ? 'Try again' : 'Clone it there'}</NoticeAction>}{stop}</>}>
    {blocked.problem ?? (blocked.clone ? `${chat.device} uses its own Git sign-in for this.` : `It has no address to clone from. Add it on ${chat.device} first.`)}</Notice>;
}

function Failed({ chat, run }) {
  const { said } = useHere();
  const { blocked, run: started } = chat.progress ?? {}, here = () => run(async () => { const { run: id } = await act(chat, 'move'); refresh(); navigate(`/chat/${id}`); });
  return <Notice kind="problem" title={`${chat.device} did not run this.`} actions={<>{!started && chat.mine && <NoticeAction kind="problem" onClick={here}>Run on {said}</NoticeAction>}{chat.mine && <NoticeAction kind="problem" secondary onClick={() => run(async () => { await act(chat, 'cancel'); refresh(); navigate('/'); })}>Remove</NoticeAction>}</>}>{blocked?.message}</Notice>;
}

function RemoteDecision({ chat, run, agent, onOpen }) {
  const { id, question, shown = [] } = chat.progress.run;
  if (chat.watch) return <Notice kind="decision" title={`${agent} needs your answer on ${chat.device}.`}>{question.questions[0].question}</Notice>;
  return <Decision key={question.id} runId={id} request={question} artifacts={shown} screenshot={shown.find(item => item.id === question.screenshotId) ?? null} agent={agent} provider={chat.progress.run.provider} onAnswered={() => {}} onOpenArtifact={onOpen} send={body => run(() => act(chat, 'answer', body))}/>;
}

function Running({ chat, run }) {
  const { run: turn } = chat.progress, agent = providerName(turn.provider), [preview, open] = useState(null);
  const waiting = waitingIds({ interactions: turn.question ? [{ ...turn.question, status: 'pending' }] : [] }), shown = chat.watch ? [] : (turn.shown ?? []).filter(item => isShown(item) && !waiting.has(item.id));
  return <>
    {shown.length > 0 && <ShownList runId={turn.id} artifacts={shown} onOpen={open}/>}
    {turn.question ? <RemoteDecision chat={chat} run={run} agent={agent} onOpen={open}/> : <Working chat={chat} run={run} agent={agent}/>}
    <Lightbox preview={preview} onClose={() => open(null)} onNavigate={open}/>
  </>;
}

function Working({ chat, run, agent }) {
  const { run: turn } = chat.progress;
  return <>
    {turn.writing && <article className="message assistant-message streaming-message"><span className="message-author"><AuthorLogo provider={turn.provider}/>{agent} · writing</span><AgentText streaming>{turn.writing}</AgentText></article>}
    <div className="remote-running"><AgentPulse agent={agent} activity={plainMessage(turn.activity) || turn.label}/>{!chat.watch && <IconButton label={`Stop on ${chat.device}`} icon={Square} size="icon-sm" onClick={() => run(() => act(chat, 'stop'))}/>}</div>
    {!chat.online && <Notice kind="note" title={`${chat.device} cannot be reached from here.`}>The chat keeps running there. This catches up when the connection is back.</Notice>}
  </>;
}

function Progress({ chat, server, run }) {
  const phase = chat.progress?.phase;
  if (chat.state === 'failed' || phase === 'failed') return <Failed chat={chat} run={run}/>;
  if (chat.state === 'waiting' || chat.state === 'stopping') return <Waiting chat={chat} server={server} run={run}/>;
  if (phase === 'blocked' || phase === 'cloning') return <Blocked chat={chat} run={run}/>;
  return chat.progress?.run ? <Running chat={chat} run={run}/> : <AgentPulse agent={chat.device} activity={`Starting on ${chat.device}.`}/>;
}

// A message on its way to a server, or being worked on there.
export function RemoteTurn({ chat }) {
  const { error, perform } = useAction(), { servers } = useDevices(), run = action => perform(async () => { const result = await action(); refresh(); return result; });
  return <section className="history-turn" aria-label={`Turn on ${chat.device}`}>
    <span className="message-author">You{chat.from ? ` · ${chat.from}` : ''}</span>
    <div className="message operator"><p>{chat.input}</p></div>
    <Progress chat={chat} server={servers.find(item => item.origin === chat.origin)} run={run}/>
    <Problem>{error}</Problem>
  </section>;
}
