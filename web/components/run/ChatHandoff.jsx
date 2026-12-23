import { GitMerge, GitPullRequest } from 'lucide-react';
import { StatusIcon } from '@/components/StatusIcon';
import { runEntry } from '@/lib/board.mjs';
import { Link, useWorkspace } from '@/lib/workspace';

export function useTaskEntry(runId) {
  const { state } = useWorkspace();
  return runEntry({ runs: state.runs.filter(item => item.mode === 'live'), board: state.board }, runId);
}

export function LandingTurn({ landing }) {
  return <p className="landing-turn" role="status">
    <StatusIcon run={landing} landing size={14}/>
    <span>{landing.title}</span>
    {landing.reason && <span>{landing.reason}</span>}
    <Link href={`/runs/${landing.id}`}>Details</Link>
  </p>;
}

export function HandoffOutcome({ run }) {
  const pr = run.delivery?.pr;
  if (!run.landed && !pr?.url) return null;
  return <p className="handoff-outcome" role="status">
    {run.landed && <><GitMerge aria-hidden="true"/>{run.landed.pushed ? 'Pushed to' : 'Landed on'} {run.landed.target ?? 'the linked repositories'} at <Link href={`/runs/${run.landed.runId}`}>{(run.landed.commit ?? run.landed.linked[0].commit).slice(0, 12)}</Link>{run.landed.note && <span>{run.landed.note}</span>}</>}
    {pr?.url && <><GitPullRequest aria-hidden="true"/>Draft pull request <a href={pr.url} target="_blank" rel="noopener">#{pr.number ?? '?'}</a></>}
  </p>;
}
