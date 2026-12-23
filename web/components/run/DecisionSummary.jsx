import { Problem } from '@/components/ui/notice';
import { reviewFixTask } from '../../../src/briefing.mjs';
import { useState } from 'react';
import { Logo } from '@/components/Logo';
import { AgentText, MessageResults } from '@/components/AgentText';
import { Button } from '@/components/ui/button';
import { askOf } from '@/lib/board.mjs';
import { useBoardAction } from '@/lib/board-actions';
import { navigate, terminal } from '@/lib/workspace';
import { remainingQuestion } from '@/lib/question.mjs';
import { actionRequest } from '../../../src/network-ask.mjs';
import { readMessage } from '../../../src/agent-message.mjs';
import { reviewChecks } from '../../../src/run-review.mjs';

function Leftover({ options, run, busy, send }) {
  const settle = async ({ action, value }) => {
    const next = await send(...(action ? actionRequest(run.id, action) : ['/api/runs/' + run.id + '/followup', { input: value }]));
    if (next?.id && next.id !== run.id) navigate('/runs/' + next.id);
  };
  return options.map(option => <Button key={option.label} size="sm" variant={option.recommended ? 'default' : 'outline'} disabled={busy} onClick={() => settle(option)}>{option.label}</Button>);
}

export function DecisionSummary({ entry, run, question, request, children }) {
  const [expanded, expand] = useState(false);
  const { busy, error, send } = useBoardAction();
  const { latest, key, state } = entry;
  const ask = askOf(latest);
  const delivery = ask.kind === 'delivery';
  const linked = latest.linkedBlockers ?? [];
  const stopped = terminal.has(run.status);
  const actionable = stopped && !run.supersededBy && ['decision', 'review', 'awaiting'].includes(state);
  const outcome = latest.reviewOutcome;
  const message = readMessage(run.summary), text = message.prose, leftover = ask.text === remainingQuestion && !question && !request;
  const headline = leftover ? '' : question?.question || (delivery ? ask.text : linked[0]) ||
    (outcome === 'incomplete' ? 'Review incomplete' : '') || (state === 'decision' && !request && ask.text);
  const failed = reviewChecks(run).filter(check => check.status === 'failed' && !check.accepted);
  const repair = delivery && ask.options?.[0];
  const paragraphs = text.split(/\n\s*\n/);
  const lead = !headline && paragraphs[0].length < 240 ? paragraphs.shift() : '';
  const detail = paragraphs.join('\n\n');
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
    {linked.slice(1).map(item => <p key={item}>{item}</p>)}
    {!request && detail && detail !== headline && <AgentText>{detail}</AgentText>}
    <MessageResults message={message}/>
    {leftover && <h2>{remainingQuestion}</h2>}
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
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => update('', { done: true })}>Mark done</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => update('/pause', {})}>Later</Button>
    </div>}
    <Problem>{error}</Problem>
    <details onToggle={event => expand(event.currentTarget.open)}>
      <summary>Conversation and activity</summary>
      {expanded && children}
    </details>
  </article>;
}
