import { Fragment } from 'react';
import { Activity, FileCode2, FlaskConical, Image, Terminal, Wrench } from 'lucide-react';
import { Link, useWorkspace } from '@/lib/workspace';
import { EvidenceGroup } from '@/components/run/Artifacts';
import { evidenceLabel, groupEvidence } from '@/lib/evidence.mjs';
import { agentName } from '@/lib/providers.mjs';
import { parseBlockedQuestion } from '@/lib/question.mjs';
import { plainMessage, readMessage } from '../../src/agent-message.mjs';
import { heldReplies } from '@/lib/held-reply.mjs';
import { activeStatuses } from '@/lib/board.mjs';
import { AgentText } from '@/components/AgentText';
import { useSavedTask } from '@/components/run/SavedForLater';
import { WorkLog, useTurnWork } from '@/components/run/WorkLog';
import { placeWork, showsSomething } from '@/lib/work-places.mjs';
import { ShownList } from '@/components/run/Shown';
import { isShown, waitingIds } from '@/lib/shown.mjs';
import { AuthorLogo } from '@/components/ProviderIcon';
import { CommandRecord } from '@/components/run/CommandCard';
import { SetupRecord } from '@/components/run/SetupCard';
import { WindowRecord } from '@/components/run/WindowCard';
import { SteerRecord } from '@/components/run/SteerCard';
import { finishedCommands } from '@/lib/command-outcome.mjs';
import { finishedSetups } from '@/lib/setup.mjs';
import { finishedSteers } from '@/lib/steer.mjs';
import { ReadLine } from '@/components/run/ReadLine';
import { HandoffLine } from '@/components/run/HandoffCard';
import { JobCard } from '@/components/run/Jobs';
import { jobCards, jobPlaces, turnTasks } from '@/lib/jobs.mjs';
import { SubChatSummary } from '@/components/run/SubChats';
import { Speaker } from '@/components/chats/ElsewhereTurns';

const attachmentSources = new Set(['context', 'context-file']), messageOrigins = new Set(['Ticket', 'Follow-up']);
const isMessageAttachment = artifact => attachmentSources.has(artifact.source) && messageOrigins.has(artifact.check);

function entries(run) {
  const held = heldReplies(run), waiting = waitingIds(run);
  return [
    ...run.events.filter(event => event.kind !== 'raw' && !held.has(event.id)).map(event => ({ ...event, type: 'event' })),
    ...run.checks.map((check, index) => ({ id: `check-${index}`, at: check.startedAt, type: 'check', check })),
    ...run.artifacts.filter(artifact => !isMessageAttachment(artifact) && !waiting.has(artifact.id)).map(artifact => ({ id: artifact.id, at: artifact.capturedAt, type: isShown(artifact) ? 'shown' : 'artifact', artifact })),
    ...finishedCommands(run).map(request => ({ id: request.id, at: request.createdAt, type: 'command', request })),
    ...(run.interactions ?? []).filter(item => item.window?.state).map(request => ({ id: request.id, at: request.createdAt, type: 'window', request })),
    ...finishedSteers(run).map(request => ({ id: request.id, at: request.createdAt, type: 'steer', request })),
    ...finishedSetups(run).map(request => ({ id: request.id, at: request.createdAt, type: 'setup', request })),
  ].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
}

function bundles(run) {
  const result = [];
  for (const entry of entries(run)) {
    const place = { key: entry.id, at: entry.at };
    if (entry.type === 'event' && entry.kind === 'message') result.push({ ...place, type: 'message', entry });
    else if (['command', 'steer', 'window', 'setup'].includes(entry.type)) result.push({ ...place, ...entry });
    else if (entry.type === 'shown') { if (result.at(-1)?.type === 'shown') result.at(-1).artifacts.push(entry.artifact); else result.push({ ...place, type: 'shown', artifacts: [entry.artifact] }); }
    else {
      if (result.at(-1)?.type !== 'activity') result.push({ ...place, type: 'activity', entries: [] });
      result.at(-1).entries.push(entry);
    }
  }
  for (const bundle of result) if (bundle.type === 'activity') bundle.entries = groupEvidence(bundle.entries);
  return result;
}

function chainOf(run, runs) {
  const chain = [run], seen = new Set([run.id]);
  let previous = run.previousRunId;
  while (previous && !seen.has(previous)) {
    const item = runs.find(candidate => candidate.id === previous && candidate.mode === 'live');
    if (!item) break;
    chain.unshift(item); seen.add(item.id); previous = item.previousRunId;
  }
  return { chain, earlier: previous };
}

const toolLabels = { tool: ['Tool call', Wrench], files: ['File changes', FileCode2], setup: ['Setup', Terminal] };

function Time({ at }) { return at ? <time>{new Date(at).toLocaleTimeString()}</time> : null; }

function ActivityEntry({ entry, runId, onOpenArtifact }) {
  if (entry.type === 'check') return <div className={`history-check check-${entry.check.status}`}>
    <span className="entry-label"><FlaskConical size={12} aria-hidden="true"/>Mandatory check<Time at={entry.at}/></span>
    <p><strong>{entry.check.name}</strong> · attempt {entry.check.attempt} · <span className="check-status">{entry.check.status}</span></p>
    <small>Revision {entry.check.revision?.slice(0, 12) ?? 'unavailable'}</small>
    <details><summary>Command and output</summary><pre>{[entry.check.command].flat().join(' ')}{'\n\n'}{entry.check.output ?? 'Running…'}</pre></details>
  </div>;
  if (entry.type === 'evidence') {
    const label = evidenceLabel(entry.artifacts[0]), count = entry.artifacts.length;
    return <div className="history-artifact"><span className="entry-label"><Image size={12} aria-hidden="true"/>{label} · {count} {count === 1 ? 'file' : 'files'}<Time at={entry.at}/></span><EvidenceGroup runId={runId} artifacts={entry.artifacts} onOpen={onOpenArtifact}/></div>;
  }
  const [label, Icon] = toolLabels[entry.kind] ?? ['Activity', Activity];
  if (toolLabels[entry.kind]) return <details className={`history-tool ${entry.kind}`}><summary><span><Icon size={12} aria-hidden="true"/>{label}</span><span>{entry.message.split('\n')[0].slice(0, 130)}</span></summary><pre>{entry.message}</pre></details>;
  return <p className="activity-message"><Activity size={12} aria-hidden="true"/><span>{plainMessage(entry.message)}</span><Time at={entry.at}/></p>;
}

const spoken = text => plainMessage(text).replace(/\s+/g, ' ');
const summaryShown = cycle => cycle.events.some(event => event.kind === 'message' && spoken(event.message) === spoken(cycle.summary));

function AgentMessage({ agent, provider, text, saved, className = 'message assistant-message' }) {
  const { prose, proofs, remaining, question } = readMessage(text);
  return <>
    {(prose || proofs.length > 0 || remaining.length > 0) && <article className={className}><span className="message-author"><AuthorLogo provider={provider}/>{agent}</span><AgentText saved={saved}>{text}</AgentText></article>}
    {question && <article className="agent-question" aria-label="Agent question"><span className="question-eyebrow"><AuthorLogo provider={provider}/>{agent} needs your call</span><p>{parseBlockedQuestion(question).question}</p></article>}
  </>;
}

function Bundle({ bundle, cycle, current, agent, provider, saved, onOpenArtifact, onAnswer }) {
  if (bundle.type === 'shown') return <ShownList runId={cycle.id} artifacts={bundle.artifacts} onAnswer={current ? onAnswer : undefined} onOpen={onOpenArtifact}/>;
  if (bundle.type === 'command') return <CommandRecord request={bundle.request} agent={agent === 'dispatch' ? agentName(cycle) : agent}/>;
  if (bundle.type === 'setup') return <SetupRecord request={bundle.request}/>;
  if (bundle.type === 'window') return <WindowRecord request={bundle.request}/>;
  if (bundle.type === 'steer') return <SteerRecord request={bundle.request}/>;
  if (bundle.type === 'message') return <AgentMessage agent={agent} provider={provider} text={bundle.entry.message} saved={saved}/>;
  return <details className="activity-bundle"><summary>Activity · {bundle.entries.length} {bundle.entries.length === 1 ? 'update' : 'updates'}</summary><div>{bundle.entries.map(entry => <ActivityEntry key={entry.id} entry={entry} runId={cycle.id} onOpenArtifact={onOpenArtifact}/>)}</div></details>;
}

// What the agent said, showed and did, in the order it happened.
function Timeline({ cycle, current, activity, direct, worklog, onSubChat, onOpenArtifact, ...speaker }) {
  const { state } = useWorkspace(), live = activeStatuses.has(cycle.status), work = useTurnWork(cycle, { live, current, wanted: worklog });
  const shown = bundles(cycle).filter(bundle => (activity && !direct || bundle.type !== 'activity') && showsSomething(bundle));
  const agents = onSubChat ? cycle.subagents ?? [] : [], places = placeWork(shown, work.items), helpers = placeWork(shown, agents);
  const sent = placeWork(shown, (state.handoffs ?? []).filter(item => item.runId === cycle.id && item.state === 'sent')), reads = placeWork(shown, cycle.reads ?? []), jobs = placeWork(shown, jobPlaces([...(state.jobs ?? []).filter(job => job.runId === cycle.id), ...turnTasks(cycle)]));
  return <div className="timeline">{places.map(({ key, bundle, items }, index) => <Fragment key={key}>
    {bundle && <Bundle bundle={bundle} cycle={cycle} current={current} onOpenArtifact={onOpenArtifact} {...speaker}/>}
    <WorkLog run={cycle} work={work} items={items} live={live && (index === places.length - 1 || items.some(row => row.running))} onOpenArtifact={onOpenArtifact}/>
    {helpers[index].items.length > 0 && <SubChatSummary run={cycle} agents={helpers[index].items} onOpen={onSubChat}/>}
    {reads[index].items.map(item => <ReadLine key={item.id} item={item}/>)}
    {sent[index].items.map(item => <HandoffLine key={item.id} item={item} current={current}/>)}
    {jobCards(jobs[index].items).map(card => <JobCard key={card.id} card={card}/>)}
  </Fragment>)}</div>;
}

function Turn({ cycle, index, current, single, direct, device, onOpenArtifact, ...rest }) {
  const agent = direct ? 'dispatch' : agentName(cycle), provider = direct ? null : cycle.execution?.provider ?? cycle.provider;
  const attachments = cycle.artifacts.filter(isMessageAttachment), saved = useSavedTask(cycle);
  return <section className="history-turn" id={`turn-${cycle.id}`} aria-label={`Turn ${index + 1}`}>
    {!direct && !single && <div className="turn-heading"><h3>Turn {index + 1}{!current && ' · Historical evidence'}</h3>{!current && <Link href={`/runs/${cycle.id}?turn`}>Open run</Link>}</div>}
    {direct && device && <Speaker device={device} at={cycle.createdAt}/>}
    <div className="message operator">
      {direct && device ? null : direct ? <span className="sr-only">You</span> : <span className="message-author">You<time>{new Date(cycle.createdAt).toLocaleString()}</time></span>}
      <p>{cycle.input}</p>{attachments.length > 0 && <EvidenceGroup runId={cycle.id} artifacts={attachments} onOpen={onOpenArtifact}/>}</div>
    {direct && !current && <Link className="turn-link" href={`/chat/${cycle.id}?turn`} aria-label={`Open turn ${index + 1}`} title={new Date(cycle.createdAt).toLocaleString()}><Time at={cycle.createdAt}/></Link>}
    <Timeline cycle={cycle} current={current} direct={direct} agent={agent} provider={provider} saved={saved} onOpenArtifact={onOpenArtifact} {...rest}/>
    {cycle.summary && !activeStatuses.has(cycle.status) && !summaryShown(cycle) && <AgentMessage agent={agent} provider={provider} text={cycle.summary} saved={saved} className="result-summary"/>}
  </section>;
}

export function RunHistory({ run, runs, onOpenArtifact, activity = true, direct = false, device, worklog = false, onAnswer, onSubChat }) {
  const { chain, earlier } = chainOf(run, runs);
  return <div className="living-history" aria-label="Conversation history">
    {earlier && <Link href={`/runs/${earlier}?turn`}>Open earlier history</Link>}
    {chain.map((cycle, index) => <Turn direct={direct} device={device} worklog={worklog} key={cycle.id} cycle={cycle} index={index} current={cycle.id === run.id} single={chain.length === 1} onOpenArtifact={onOpenArtifact} activity={activity} onAnswer={onAnswer} onSubChat={onSubChat}/>)}
  </div>;
}
