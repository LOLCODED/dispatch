import { AuthorLogo } from '@/components/ProviderIcon';
import { DecisionSummary } from './DecisionSummary';
import { useEffect, useRef, useState } from 'react';
import { useTurnGlide } from '@/lib/turn-glide';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { attachAnswer } from '@/components/run/Shown';
import { OpenedFile } from '@/components/run/OpenedFile';
import { useGuideChanges } from '@/lib/guide-actions';
import { currentVersion } from '@/lib/guides.mjs';
import { OpenFileContext } from '@/lib/open-file';
import { RunHistory } from '@/components/RunHistory';
import { EarlierTurns } from '@/components/chats/ElsewhereTurns';
import { Decision } from '@/components/Decision';
import { PausedBar, pausedByRestart } from '@/components/run/PausedBar';
import { composerMode, RunComposer } from '@/components/run/RunComposer';
import { AgentPulse } from '@/components/run/AgentPulse';
import { runningAppUrl } from '@/components/run/AppFrame';
import { api, Link, navigate, terminal, useWorkspace } from '@/lib/workspace';
import { useScrollShadow } from '@/lib/scroll-shadow';
import { useSmoothText } from '@/lib/smooth-text';
import { endChaser } from '@/lib/end-chaser';
import { ApprovalCard } from '@/components/run/ApprovalCard';
import { CommandCard } from '@/components/run/CommandCard';
import { SetupCard } from '@/components/run/SetupCard';
import { WindowCard } from '@/components/run/WindowCard';
import { SteerCard } from '@/components/run/SteerCard';
import { ParkCard, ParkedBar } from '@/components/run/ParkCard';
import { HandoffCard } from '@/components/run/HandoffCard';
import { AskingBar } from '@/components/work/AskingBar';
import { JobStrip, useParkedJobs } from '@/components/run/Jobs';
import { usePlanFor } from '@/lib/parked';
import { prefersReducedMotion } from '@/lib/motion';
import { agentName } from '@/lib/providers.mjs';
import { AgentText } from '@/components/AgentText';
import { HandoffOutcome, LandingTurn, useTaskEntry } from '@/components/run/ChatHandoff';
import { pausedByOwner } from '@/lib/pause.mjs';
import { plainMessage } from '../../../src/agent-message.mjs';
import { actionRequest } from '../../../src/network-ask.mjs';

const activityText = (run, event) => ({ queued: run.previousRunId ? 'Continuing your ticket.' : 'Your ticket is queued.', preparing: 'Getting the repository ready.', implementing: run.mergeIn ? `${agentName(run)} is resolving conflicts.` : `${agentName(run)} is working on your ticket.`, repairing: `${agentName(run)} is addressing check or review findings.`, reviewing: `An independent ${agentName(run)} session is reviewing the checked changes.`, validating: 'Testing the changes.', publishing: 'Saving the tested result.', ready: 'The result is ready for your review.' }[event.kind] ?? plainMessage(event.message));

function currentActivity(run, labels) {
  if (run.waitingForRecipe) return 'Waiting for another ticket’s check command to finish.';
  const latest = run.events.filter(event => !['message', 'raw', 'tool', 'files', 'setup'].includes(event.kind)).at(-1);
  return latest ? activityText(run, latest) : labels[run.status] ?? run.status;
}

// Follows content growth (including smoothed streaming text) only while the reader is at the end.
function useFollowScroll(summary, turn, writing) {
  const ref = useRef(null), chaser = useRef(null), lastTop = useRef(0), isWriting = useRef(writing), pinned = useRef(true), gliding = useTurnGlide(ref, turn, summary), [following, setFollowing] = useState(true);
  isWriting.current = writing;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The summary and the whole conversation are different texts, so a place in one means nothing in the other.
    pinned.current = true; setFollowing(true);
    const chase = chaser.current = endChaser(element);
    const follow = () => { if (pinned.current && !gliding.current) { chase.stop(); element.scrollTop = element.scrollHeight; } };
    const followWriting = () => {
      const near = element.scrollHeight - element.scrollTop - element.clientHeight < element.clientHeight / 2;
      if (!isWriting.current || !near || prefersReducedMotion()) follow();
      else if (pinned.current && !gliding.current) chase.start();
    };
    follow();
    const mutations = new MutationObserver(followWriting), resize = new ResizeObserver(follow);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    resize.observe(element);
    // Pictures arrive after the text. A summary stops following once it is touched, so unfolding a part of it does not jump.
    element.addEventListener('load', follow, true);
    const release = () => { if (summary) pinned.current = false; };
    for (const touch of ['pointerdown', 'keydown']) element.addEventListener(touch, release);
    return () => { chase.stop(); mutations.disconnect(); resize.disconnect(); element.removeEventListener('load', follow, true); for (const touch of ['pointerdown', 'keydown']) element.removeEventListener(touch, release); };
  }, [summary]);
  const onScroll = event => {
    const element = event.currentTarget, top = element.scrollTop, gap = element.scrollHeight - top - element.clientHeight;
    const wentUp = top < lastTop.current - 1 && gap > 2;
    lastTop.current = top;
    if (gliding.current) return;
    if (wentUp) chaser.current?.stop();
    const follows = !wentUp && (gap < 64 || Boolean(chaser.current?.moving()));
    pinned.current = follows; setFollowing(follows);
  };
  const followLatest = () => { pinned.current = true; setFollowing(true); ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: prefersReducedMotion() ? 'instant' : 'smooth' }); };
  return { ref, following, onScroll, followLatest };
}

const providerOf = run => run.execution?.provider ?? run.provider;

function StreamingMessage({ agent, provider, text }) {
  const shown = useSmoothText(text);
  return <article className="message assistant-message streaming-message"><span className="message-author"><AuthorLogo provider={provider}/>{agent} · writing</span><AgentText streaming>{shown}</AgentText></article>;
}

function questionRequest(run, question) {
  return { id: 'question', questions: [{ id: 'answer', question: `How should ${agentName(run)} continue?`, options: question.options, label: 'Your answer' }] };
}

const answerQuestion = (run, options) => ({ answers: { answer }, requestId, ...attachments }) => {
  const chosen = options.find(option => option.label === answer);
  if (chosen?.action) return api(...actionRequest(run.id, chosen.action));
  return api(`/api/runs/${run.id}/followup`, { input: chosen?.value ?? answer, ...attachments });
};

const asksQuestion = (run, request, question) => Boolean(question) && !run.supersededBy && !request && composerMode(run) === 'followup';
export const hasPendingDecision = (run, request, question) => Boolean(request) || asksQuestion(run, request, question);

export function PendingDecision({ run, request, question, onContinue, onUpdate, onOpenArtifact, answerRef, showQuestion = false }) {
  const agent = agentName(run);
  const answered = next => { onUpdate(next); if (next.id !== run.id) onContinue ? onContinue(next.id) : navigate(`/runs/${next.id}`); };
  if (request?.command) return <CommandCard key={request.id} run={run} request={request} agent={agent}/>;
  if (request?.setup) return <SetupCard key={request.id} run={run} request={request}/>;
  if (request?.window) return <WindowCard key={request.id} run={run} request={request}/>;
  if (request?.steer) return <SteerCard key={request.id} run={run} request={request}/>;
  if (request?.approval) return <ApprovalCard key={request.id} run={run} request={request} onUpdate={onUpdate}/>;
  if (request) return <Decision key={request.id} runId={run.id} request={request} agent={agent} provider={providerOf(run)} onAnswered={onUpdate} screenshot={run.artifacts?.find(artifact => artifact.id === request.screenshotId) ?? null} artifacts={run.artifacts ?? []} appUrl={request.source === 'risk' ? null : runningAppUrl(run)} onOpenArtifact={onOpenArtifact} answerRef={answerRef}/>;
  if (!asksQuestion(run, request, question)) return null;
  return <>
    {showQuestion && <div className="question-bar-text"><AgentText results={false}>{question.question}</AgentText></div>}
    <Decision key={question.question} runId={run.id} request={questionRequest(run, question)} agent={agent} heading={false} onAnswered={answered} send={answerQuestion(run, question.options)} onOpenArtifact={onOpenArtifact} answerRef={answerRef}/>
  </>;
}

export function ChatTile({ run, history, labels, request, question, draft, setDraft, composerRef, answerRef, onContinue, onUpdate, onOpenArtifact, onSubChat, onRead, onSay, activity = true, decisionElsewhere = false }) {
  const done = terminal.has(run.status), working = !done && run.status !== 'queued', agent = agentName(run);
  const asking = asksQuestion(run, request, question);
  const showComposer = !run.supersededBy && !request && !asking && Boolean(!done || run.sessionId || draft.trim());
  const { state } = useWorkspace(), entry = useTaskEntry(run.id), landing = entry?.landing;
  const pausedHere = pausedByOwner(run, entry), paused = pausedHere || Boolean(state.desktop) && pausedByRestart(run);
  const handoffs = (state.handoffs ?? []).filter(item => item.runId === run.id), offer = done && handoffs.find(item => item.state === 'offered');
  const plan = usePlanFor(run.id), parked = done && plan?.state === 'waiting', chatRuns = [run.id, ...history.map(item => item.id)], waitsFor = useParkedJobs(parked ? plan : null, chatRuns);
  const summary = Boolean(state.desktop && !plan && !handoffs.length && !paused && !decisionElsewhere && entry?.latest.id === run.id &&
    (request && !request.command && !request.steer && !request.window && !request.setup && !request.approval || question || done && (entry.latest.reviewOutcome || entry.state === 'decision' && !entry.latest.pushProblem || entry.latest.linkedBlockers?.length)));
  const direct = state.desktop && run.kind === 'answer' && !summary;
  const scroll = useFollowScroll(summary, run.id, Boolean(run.streamingMessage)), [opening, setOpened] = useState(null), opened = currentVersion(opening, [run, ...history], useGuideChanges());
  const openFile = file => { setOpened(file); onRead?.(); };
  const earlier = [run, ...history].find(item => item.shared)?.shared.previous;
  const answerPage = showComposer ? (text, data) => { attachAnswer(`run:${run.id}`, data); setDraft(text); composerRef?.current?.focus?.(); } : undefined;
  const transcript = <>{earlier && <EarlierTurns from={earlier}/>}
    <RunHistory onSubChat={onSubChat} direct={direct} worklog={state.desktop && activity} device={earlier && state.shared?.name} run={run} runs={history} onOpenArtifact={onOpenArtifact} activity={activity} onAnswer={answerPage}/></>;
  useScrollShadow(scroll.ref);
  return <OpenFileContext value={openFile}><div className="chat-tile" data-direct={direct || undefined}>
    <AskingBar except={chatRuns}/>
    {opened && <OpenedFile {...opened} onSay={onSay} waiting={Boolean(request) || asking} onBack={() => setOpened(null)}/>}
    <div className="conversation-area">
      <section inert={Boolean(opened)} ref={scroll.ref} tabIndex={0} onScroll={scroll.onScroll} className="conversation" aria-label="Task conversation">
        {summary ? <DecisionSummary entry={entry} run={run} question={question} request={request} onAnswer={answerPage} onOpenArtifact={onOpenArtifact}>{transcript}</DecisionSummary> : transcript}
        {run.streamingMessage && <StreamingMessage agent={direct ? 'dispatch' : agent} provider={direct ? null : providerOf(run)} text={run.streamingMessage}/>}
        {!decisionElsewhere && <PendingDecision onContinue={onContinue} run={run} request={request} question={question} onUpdate={onUpdate} onOpenArtifact={onOpenArtifact} answerRef={answerRef}/>}
        {done && plan && !parked && <ParkCard key={plan.id + plan.state} plan={plan}/>}
        {offer && <HandoffCard key={offer.id} item={offer}/>}
        {done && <HandoffOutcome run={run}/>}
        {landing && <LandingTurn landing={landing}/>}
        <AnimatePresence initial={false}>{working && !request && <motion.div key="pulse" exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.3 }}><AgentPulse agent={agent} activity={activity ? currentActivity(run, labels) : null}/></motion.div>}</AnimatePresence>
      </section>
      <div className="latest-space"><AnimatePresence>{!scroll.following && <motion.div className="latest-button" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}><IconButton variant="secondary" label="Latest" icon={ArrowDown} onClick={scroll.followLatest}/></motion.div>}</AnimatePresence></div>
    </div>
    {(run.supersededBy || showComposer) && <div className="run-dock" inert={Boolean(opened)}>
      {run.supersededBy && <Button variant="outline" asChild><Link href={`/runs/${run.supersededBy}`}>Back to the chat<ArrowUpRight aria-hidden="true"/></Link></Button>}
      {parked && <ParkedBar key={plan.id} plan={plan} work={waitsFor}/>}
      {paused && <PausedBar run={run} itemKey={pausedHere ? entry.key : undefined}/>}
      {!waitsFor.length && <JobStrip runIds={chatRuns}/>}
      {showComposer && <RunComposer paused={paused} onContinue={onContinue} key={run.id} run={run} question={question} draft={draft} setDraft={setDraft} composerRef={composerRef} onUpdate={onUpdate}/>}
    </div>}
  </div></OpenFileContext>;
}
