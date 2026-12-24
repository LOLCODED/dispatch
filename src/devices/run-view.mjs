import { lastLines, plainMessage } from '../agent-message.mjs';
import { labels } from '../catalog.mjs';
import { shownFiles } from '../shown.mjs';

const quiet = new Set(['message', 'raw', 'tool', 'files', 'setup']);

function questionOf(run) {
  const pending = run.interactions?.find(item => item.status === 'pending');
  if (!pending) return null;
  const { id, questions, review, screenshotId } = pending;
  return { id, questions, ...(review && { review: { ...review, appUrl: undefined } }), ...(screenshotId && { screenshotId }) };
}

// What another device sees of a run while it works.
export function runView(run) {
  const latest = run.events.filter(event => !quiet.has(event.kind)).at(-1), question = questionOf(run);
  return {
    id: run.id, status: run.status, label: labels[run.status] ?? run.status, provider: run.provider, model: run.execution?.model ?? null, project: run.project?.name ?? null, access: run.access,
    activity: plainMessage(latest?.message).slice(0, 500), writing: lastLines(run.streamingMessage ?? '', 6000), question,
    shown: shownFiles(run, [question?.screenshotId, ...(question?.review?.screenshots ?? []).map(item => item.id)]),
  };
}
