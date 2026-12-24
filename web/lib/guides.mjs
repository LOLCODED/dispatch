export const isRemoved = (guide, changes) => changes[guide.key] ?? Boolean(guide.removed);

// The newest version of each guide in a chat, latest first.
export function latestGuides(turns, changes = {}) {
  const latest = new Map();
  for (const turn of turns) for (const artifact of turn.artifacts ?? []) {
    const { guide } = artifact;
    if (guide && guide.version > (latest.get(guide.key)?.artifact.guide.version ?? 0)) latest.set(guide.key, { runId: turn.id, artifact });
  }
  return [...latest.values()].filter(({ artifact: { guide } }) => !isRemoved(guide, changes)).sort((a, b) => b.artifact.capturedAt.localeCompare(a.artifact.capturedAt));
}

// What an opened file shows now: a guide follows its newest version and closes when it is removed; any other file stays as it is.
export function currentVersion(opened, turns, changes = {}) {
  const guide = opened?.artifact.guide;
  if (!guide) return opened;
  if (isRemoved(guide, changes)) return null;
  return latestGuides(turns, changes).find(({ artifact }) => artifact.guide.key === guide.key) ?? opened;
}
