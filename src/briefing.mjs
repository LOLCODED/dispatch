import { pullRequestState } from './board-state.mjs';

// A finished CLI turn can still be an unsuccessful review. Only count an
// explicit verdict, and let missing evidence override a positive opening.
export function reviewRequest(run) {
  return run.kind === 'answer' && /\breview(?:ing)?\b|\bPR\s*#?\d+|\/pull\/\d+/i.test([run.title, run.input?.slice(0, 500)].join(' '));
}

export function reviewOutcome(run) {
  if (!reviewRequest(run)) return;
  if (['blocked', 'failed', 'budget_exceeded', 'interrupted', 'cancelled'].includes(run.status)) return 'incomplete';
  if (run.status !== 'ready') return;
  const report = (run.summary || '').replace(/[*#`]/g, '').trim();
  const verdict = report.replace(/^verdict\s*[:–—-]\s*/i, '');
  if (!report || /\b(?:review incomplete|inconclusive|inaccessible|missing evidence|access denied|permission denied|unable to (?:review|access|fetch)|(?:cannot|could not|couldn['’]t|can['’]t) (?:review|access|fetch|verify|inspect|read))\b/i.test(report)) return 'incomplete';
  if (/^(?:hold|blocked|do not merge|not (?:ready|safe|good) to merge|changes requested|request changes|needs? changes|action required|findings?|good to merge\?*\s*:\s*no)\b/i.test(verdict)) return 'findings';
  if (/^(?:no (?:actionable |blocking )?findings|no actionable issues|approved?|good to merge\?*\s*:\s*yes)(?:[.!]|$)/i.test(verdict) &&
      !/\b(?:but|except|however|unverified|not reviewed|not checked|not tested|failed|incomplete)\b/i.test(report)) return 'clear';
  return 'unknown';
}

const prReasons = { ci: 'CI failed', conflicts: 'Merge conflicts', changes: 'Changes requested', closed: 'Closed without merging' };
export function linkedBlockers(run) {
  return (run.linked ?? []).flatMap(member => {
    const reason = prReasons[pullRequestState(member)];
    return reason ? [member.name + ' #' + member.delivery.pr.number + ' · ' + reason] : [];
  });
}

export function desktopBrief(view) {
  const decisions = [], counts = { clear: 0, findings: 0, incomplete: 0, unknown: 0 };
  for (const entry of [...view.decision, ...view.review, ...view.awaiting]) {
    if (entry.state === 'paused') continue;
    const run = entry.latest;
    const outcome = run.reviewOutcome ?? reviewOutcome(run);
    if (outcome) counts[outcome]++;
    const linked = run.linkedBlockers ?? linkedBlockers(run);
    if (entry.state === 'decision' || linked.length || outcome === 'findings' || outcome === 'incomplete') {
      decisions.push({ ...entry, outcome, linked });
    }
  }
  return { decisions, counts, background: view.active.length + view.reviewing.length + view.queued.length };
}
