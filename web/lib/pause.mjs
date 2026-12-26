import { terminal } from '../../src/catalog.mjs';
import { hasPendingRequest } from '../../src/board-state.mjs';

const notPausable = new Set(['queued', 'publishing', 'landing']);

export const canPause = (run, entry) => entry?.latest.id === run.id && Boolean(run.sessionId) && !terminal.has(run.status) && !notPausable.has(run.status) && !run.handingOff && !hasPendingRequest(run);

export const pausedByOwner = (run, entry) => terminal.has(run.status) && entry?.state === 'paused' && entry.latest.id === run.id && entry.item.pause?.stoppedTurn === true && !run.supersededBy;

// Fields and terminals that give Escape a meaning of their own.
const ownsEscape = 'input, select, .desk-screen, [role=dialog], [role=alertdialog]';

export const pausesAgent = event => event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && !event.target.closest?.(ownsEscape);
