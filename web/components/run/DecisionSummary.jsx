import { Problem } from '@/components/ui/notice';
import { reviewFixTask } from '../../../src/briefing.mjs';
import { useState } from 'react';
import { Logo } from '@/components/Logo';
import { Markdown } from '@/components/Markdown';
import { Button } from '@/components/ui/button';
import { askOf } from '@/lib/board.mjs';
import { useBoardAction } from '@/lib/board-actions';
import { navigate, terminal } from '@/lib/workspace';
import { reviewChecks } from '../../../src/run-review.mjs';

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
  const text = (run.summary || '').split(/^DISPATCH_(?:BLOCKED|REMAINING|COMMIT):/m)[0].trim();
  const headline = question?.question || (delivery ? ask.text : linked[0]) ||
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
    <div className="brand"><Logo/>Dispatch</div>
    {headline && <h2>{headline}</h2>}
    {lead && <Markdown className="decision-lead">{lead}</Markdown>}
    {linked.slice(1).map(item => <p key={item}>{item}</p>)}
    {!request && detail && detail !== headline && <Markdown>{detail}</Markdown>}
    {!!failed.length && <p className="risk-warning">Failed checks · {failed.map(check => check.name).join(', ')}</p>}
    {actionable && !request && !question && <div className="summary-actions">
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
