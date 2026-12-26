import { Activity, FileCode2, FlaskConical, Image, Terminal, Wrench } from 'lucide-react';
import { Link } from '@/lib/workspace';
import { EvidenceGroup } from '@/components/run/Artifacts';
import { evidenceLabel, groupEvidence } from '@/lib/evidence.mjs';
import { agentName } from '@/lib/providers.mjs';
import { parseBlockedQuestion } from '@/lib/question.mjs';
import { plainMessage, readMessage } from '../../src/agent-message.mjs';
import { heldReplies } from '@/lib/held-reply.mjs';
import { activeStatuses } from '@/lib/board.mjs';
import { AgentText } from '@/components/AgentText';
import { useSavedTask } from '@/components/run/SavedForLater';
import { WorkLog } from '@/components/run/WorkLog';
import { ShownList } from '@/components/run/Shown';
import { isShown, waitingIds } from '@/lib/shown.mjs';
import { AuthorLogo } from '@/components/ProviderIcon';
import { CommandRecord } from '@/components/run/CommandCard';
import { finishedCommands } from '@/lib/command-outcome.mjs';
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
  ].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
}

function bundles(run) {
  const result = [];
  for (const entry of entries(run)) {
    if (entry.type === 'event' && entry.kind === 'message') result.push({ type: 'message', entry });
    else if (entry.type === 'command') result.push(entry);
    else if (entry.type === 'shown') { if (result.at(-1)?.type === 'shown') result.at(-1).artifacts.push(entry.artifact); else result.push({ type: 'shown', artifacts: [entry.artifact] }); }
    else {
      if (result.at(-1)?.type !== 'activity') result.push({ type: 'activity', entries: [] });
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
    {question && <article className="agent-question" aria-label="Agent question"><span className="question-eyebrow">{agent} needs your call</span><p>{parseBlockedQuestion(question).question}</p></article>}
  </>;
}

function Turn({ cycle, index, current, single, onOpenArtifact, activity, direct, device, worklog, onAnswer, onSubChat }) {
  const agent = direct ? 'dispatch' : agentName(cycle), provider = direct ? null : cycle.execution?.provider ?? cycle.provider;
  const attachments = cycle.artifacts.filter(isMessageAttachment), saved = useSavedTask(cycle);
  return <section className="history-turn" id={`turn-${cycle.id}`} aria-label={`Turn ${index + 1}`}>
    {!direct && !single && <div className="turn-heading"><h3>Turn {index + 1}{!current && ' · Historical evidence'}</h3>{!current && <Link href={`/runs/${cycle.id}?turn`}>Open run</Link>}</div>}
    {direct && device && <Speaker device={device} at={cycle.createdAt}/>}
    <div className="message operator">
      {direct && device ? null : direct ? <span className="sr-only">You</span> : <span className="message-author">You<time>{new Date(cycle.createdAt).toLocaleString()}</time></span>}
      <p>{cycle.input}</p>{attachments.length > 0 && <EvidenceGroup runId={cycle.id} artifacts={attachments} onOpen={onOpenArtifact}/>}</div>
    {direct && !current && <Link className="turn-link" href={`/chat/${cycle.id}?turn`} aria-label={`Open turn ${index + 1}`} title={new Date(cycle.createdAt).toLocaleString()}><Time at={cycle.createdAt}/></Link>}
    <div className="timeline">{bundles(cycle).filter(bundle => activity && !direct || bundle.type !== 'activity').map((bundle, position) => bundle.type === 'shown' ? <ShownList key={bundle.artifacts[0].id} runId={cycle.id} artifacts={bundle.artifacts} onAnswer={current ? onAnswer : undefined} onOpen={onOpenArtifact}/> : bundle.type === 'command' ? <CommandRecord key={bundle.id} request={bundle.request} agent={agent === 'dispatch' ? agentName(cycle) : agent}/> : bundle.type === 'message'
      ? <AgentMessage key={bundle.entry.id} agent={agent} provider={provider} text={bundle.entry.message} saved={saved}/>
      : <details className="activity-bundle" key={position}><summary>Activity · {bundle.entries.length} {bundle.entries.length === 1 ? 'update' : 'updates'}</summary><div>{bundle.entries.map(entry => <ActivityEntry key={entry.id} entry={entry} runId={cycle.id} onOpenArtifact={onOpenArtifact}/>)}</div></details>)}</div>
    {worklog && <WorkLog run={cycle} current={current} live={activeStatuses.has(cycle.status)} onOpenArtifact={onOpenArtifact}/>}
    {onSubChat && <SubChatSummary run={cycle} onOpen={onSubChat}/>}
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
