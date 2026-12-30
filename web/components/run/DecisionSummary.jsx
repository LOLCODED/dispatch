import { Problem } from '@/components/ui/notice';
import { reviewFixTask } from '../../../src/briefing.mjs';
import { useState } from 'react';
import { Logo } from '@/components/Logo';
import { AgentText, MessageResults } from '@/components/AgentText';
import { Button } from '@/components/ui/button';
import { askOf } from '@/lib/board.mjs';
import { useBoardAction } from '@/lib/board-actions';
import { navigate, terminal } from '@/lib/workspace';
import { ShownList } from '@/components/run/Shown';
import { remainingQuestion } from '@/lib/question.mjs';
import { isShown, waitingIds } from '@/lib/shown.mjs';
import { actionRequest } from '../../../src/network-ask.mjs';
import { readMessage } from '../../../src/agent-message.mjs';
import { reviewableChange, reviewChange, reviewChecks } from '../../../src/run-review.mjs';

function Leftover({ options, run, busy, send }) {
  const settle = async ({ action, value }) => {
    const next = await send(...(action ? actionRequest(run.id, action) : ['/api/runs/' + run.id + '/followup', { input: value }]));
    if (next?.id && next.id !== run.id) navigate('/runs/' + next.id);
  };
  const variant = option => option.recommended ? 'default' : option.quiet ? 'ghost' : 'outline';
  return options.filter(option => option.action || run.sessionId).map(option => <Button key={option.label} size="sm" variant={variant(option)} disabled={busy} onClick={() => settle(option)}>{option.label}</Button>);
}

const words = text => text.trim().replace(/\.$/, '').toLowerCase();

// The review header above a finished change already leads with what changed, so the answer below it does not repeat that as a headline.
function answerParts(run, text, headline) {
  const paragraphs = text.split(/\n\s*\n/), above = reviewableChange(run);
  if (above && words(paragraphs[0]) === words(reviewChange(run))) paragraphs.shift();
  const lead = !above && !headline && paragraphs[0].length < 240 ? paragraphs.shift() : '';
  return { lead, detail: paragraphs.join('\n\n') };
}

// What the agent made to be looked at stays in sight; only the way there is folded away.
function ShownHere({ run, onAnswer, onOpen }) {
  const waiting = waitingIds(run), artifacts = (run.artifacts ?? []).filter(artifact => isShown(artifact) && !waiting.has(artifact.id));
  return artifacts.length > 0 && <ShownList runId={run.id} artifacts={artifacts} onAnswer={onAnswer} onOpen={onOpen}/>;
}

export function DecisionSummary({ entry, run, question, request, onAnswer, onOpenArtifact, children }) {
  const [expanded, expand] = useState(false);
  const { busy, error, send } = useBoardAction();
  const { latest, key, state } = entry;
  const ask = askOf(latest);
  const delivery = ask.kind === 'delivery';
  const linked = latest.linkedBlockers ?? [];
  const stopped = terminal.has(run.status);
  const actionable = stopped && !run.supersededBy && ['decision', 'review', 'awaiting'].includes(state);
  const outcome = latest.reviewOutcome;
  const message = readMessage(run.summary), text = message.prose, leftover = ask.text === remainingQuestion && !question && !request, asks = Boolean(ask.text) && [latest.remaining?.asks, latest.yours?.asks].includes(ask.text), waits = asks || ask.yours;
  const headline = leftover || ask.yours && !question ? '' : question?.question || (delivery ? ask.text : linked[0]) ||
    (outcome === 'incomplete' ? 'Review incomplete' : '') || (state === 'decision' && !request && ask.text);
  const failed = reviewChecks(run).filter(check => check.status === 'failed' && !check.accepted);
  const repair = delivery && ask.options?.[0];
  const { lead, detail } = answerParts(run, text, headline);
  const update = async (suffix, body) => {
    if (await send('/api/board/items/' + key + suffix, body)) navigate('/');
  };
  async function saveFix() {
    const task = await send('/api/tasks', reviewFixTask(latest, text));
    if (task) navigate('/?task=' + task.id + '#tasks');
  }
  return <article className="decision-summary">
    <div className="brand"><Logo/>dispatch</div>
    {headline && <h2>{headline}</h2>}
    {lead && <AgentText className="decision-lead">{lead}</AgentText>}
    <ShownHere run={run} onAnswer={onAnswer} onOpen={onOpenArtifact}/>
    {linked.slice(1).map(item => <p key={item}>{item}</p>)}
    {!request && detail && detail !== headline && <AgentText>{detail}</AgentText>}
    <MessageResults message={message}/>
    {leftover && <p className="summary-question">{remainingQuestion}</p>}
    {!!failed.length && <p className="risk-warning">Failed checks · {failed.map(check => check.name).join(', ')}</p>}
    {actionable && !request && !question && <div className="summary-actions">
      {leftover && <Leftover options={ask.options} run={run} busy={busy} send={send}/>}
      {repair && latest.resumable && <Button size="sm" disabled={busy} onClick={async () => {
        const next = await send('/api/runs/' + run.id + '/delivery/repair', { reason: repair.reason });
        if (next?.id) navigate('/runs/' + next.id);
      }}>{repair.label}</Button>}
      {outcome === 'findings' && <Button size="sm" disabled={busy} onClick={saveFix}>Save fix as task</Button>}
      {outcome === 'incomplete' && latest.resumable && <Button size="sm" disabled={busy} onClick={async () => {
        const next = await send('/api/runs/' + run.id + '/followup', { input: 'Retry the read-only review. Identify any evidence still missing.' });
        if (next?.id) navigate('/runs/' + next.id);
      }}>Retry review</Button>}
      {!leftover && !waits && <Button size="sm" variant="secondary" disabled={busy} onClick={() => update('', { done: true })}>Mark done</Button>}
      {!leftover && !waits && <Button size="sm" variant="ghost" disabled={busy} onClick={() => update('/pause', {})}>Later</Button>}
    </div>}
    <Problem>{error}</Problem>
    <details onToggle={event => expand(event.currentTarget.open)}>
      <summary>Conversation and activity</summary>
      {expanded && children}
    </details>
  </article>;
}
