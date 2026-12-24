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
