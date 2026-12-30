import { CircleCheck, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HandoffActions, PushProblem } from '@/components/run/HandoffActions';
import { ResultButtons, ResultOutcomes } from '@/components/run/ResultActions';
import { checkCounts, reviewChecks, reviewChange } from '../../../src/run-review.mjs';

function Verification({ run, onChecks }) {
  const checks = reviewChecks(run), counts = checkCounts(checks);
  const entries = [
    [counts.passed, counts.passed === 1 ? 'check passed' : 'checks passed'],
    [counts.skipped, 'skipped by policy'],
    [counts.accepted, 'base failures accepted'],
    [counts.other, 'other outcomes'],
  ];
  const summary = entries.filter(([count]) => count).map(([count, text]) => `${count} ${text}`).join(' · ');
  return <div className="run-review-verification">
    {counts.passed ? <CircleCheck size={15} aria-hidden="true" className="run-review-passed"/> : <FlaskConical size={15} aria-hidden="true"/>}
    {checks.length && onChecks ? <button type="button" onClick={onChecks} aria-label="View recorded checks">{summary}</button> : <span>{summary || 'No check results recorded'}</span>}
    {run.headSha && !run.landed?.pushed && <code title={run.headSha}>{run.headSha.slice(0, 8)}</code>}
  </div>;
}

export function RunReview({ run, onContinue, decision, onChecks }) {
  return <section className="run-review" aria-label="Review result">
    <div className="run-review-copy">
      <h2>{run.supersededBy ? 'Earlier result' : 'What changed'}</h2>
      <p className="run-review-summary">{reviewChange(run) || run.title}</p>
      <Verification run={run} onChecks={onChecks}/>
    </div>
    <PushProblem run={run}/>
    <ResultOutcomes run={run}/>
    <div className="run-review-footer">
      <HandoffActions run={run}/>
      <ResultButtons run={run}/>
      {onContinue && <Button size="sm" variant="ghost" onClick={onContinue}>{decision ? 'Review open decision' : 'Ask for changes'}</Button>}
    </div>
  </section>;
}
