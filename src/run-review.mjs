import { parseSubject } from './conventional-commit.mjs';
import { splitRemaining } from './remaining.mjs';

export const reviewableChange = run => run.status === 'ready' && run.kind !== 'landing' && run.kind !== 'answer' && !run.answered && Boolean(run.revision);
const isScreenshot = artifact => ['image/png', 'image/jpeg'].includes(artifact.mimeType);
export const reviewChange = run => parseSubject(run.commitSubject).description ||
  splitRemaining(run.summary).before.trim().split(/\n\s*\n/)[0].slice(0, 280);

export function reviewChecks(run) {
  const revisions = new Map((run.linked ?? []).map(member => [member.projectId, member.revision]));
  return (run.checks ?? []).filter(check => {
    const revision = check.linked ? revisions.get(check.linked) : run.revision;
    return revision && check.revision === revision && check.attempt === run.attempt;
  });
}

export function checkCounts(checks) {
  const counts = { passed: 0, skipped: 0, accepted: 0, other: 0 };
  for (const check of checks) {
    if (check.accepted) counts.accepted++;
    else if (check.status === 'passed' || check.status === 'skipped') counts[check.status]++;
    else counts.other++;
  }
  return counts;
}

export function reviewVisuals(run) {
  const images = (run.artifacts ?? []).filter(artifact =>
    isScreenshot(artifact) && artifact.stepId && artifact.attempt === run.attempt);
  const passed = reviewChecks(run).filter(check => check.status === 'passed' && !check.accepted);
  const checked = images.filter(artifact => passed.some(check =>
    artifact.revision === check.revision && (check.artifactIds?.includes(artifact.id) ??
      (!check.linked && !artifact.source && artifact.check === check.name))));
  if (checked.length) return { kind: 'check', images: checked };
  return { kind: 'browser', images: images.filter(artifact => {
    if (artifact.source !== 'browser') return false;
    if (!artifact.revision) return true; // Older or external observations stay visibly unbound.
    const owner = artifact.repository === run.projectId ? run : run.linked?.find(member => member.projectId === artifact.repository);
    return owner?.revision === artifact.revision;
  }) };
}

export function reviewComparisons(run) {
  const artifacts = run.artifacts ?? [];
  const byId = new Map(artifacts.filter(isScreenshot).map(artifact => [artifact.id, artifact]));
  const baselines = artifacts.filter(artifact => artifact.source === 'base-check' && artifact.baseline && artifact.revision && isScreenshot(artifact));
  if (!baselines.length) return [];
  const checks = reviewChecks(run).filter(check => check.status === 'passed' && !check.accepted && check.recipeDigest);
  return checks.flatMap(check => {
    const member = check.linked && run.linked?.find(item => item.projectId === check.linked);
    const repository = member?.projectId ?? run.projectId, base = member?.baseSha ?? run.baseSha;
    return (check.artifactIds ?? []).flatMap(id => {
      const after = byId.get(id);
      if (!after || after.source === 'base-check' || after.attempt !== check.attempt || after.revision !== check.revision) return [];
      const before = baselines.findLast(item => item.baseline.repository === repository && item.baseline.commit === base &&
        item.baseline.check === check.name && item.baseline.recipe === check.recipeDigest && item.name === after.name);
      return before ? [{ before, after, check: check.name }] : [];
    });
  });
}
