import { existsSync } from 'node:fs';
import { terminal } from './catalog.mjs';
import { InputError } from './engine.mjs';
import { retryInput } from './retry-input.mjs';

const leftovers = ['finishedAt', 'question', 'usageLimit', 'usageRecoveryProblem', 'blockedTree', 'signIn'];

// Its agent never heard what was asked, so there is no session to go on in. A worktree that was already made is not made twice.
function startsOver(run) {
  if (run.kind === 'landing' || run.sessionId && run.workerTurns?.length) return false;
  return run.kind === 'answer' || !run.workerTurns?.length && (Boolean(run.previousRunId) || !existsSync(run.workspace));
}
const goesOn = run => run.kind !== 'landing' && Boolean(run.sessionId) && existsSync(run.workspace);
export const canRetry = run => terminal.has(run.status) && !run.supersededBy && !run.worktreeRemovedAt && (startsOver(run) || goesOn(run));

export async function retry(live, id) {
  const { engine } = live, run = engine.get(id);
  await engine.active.get(id)?.promise;
  if (!canRetry(run)) throw new InputError('This cannot be tried again from here. Open the chat to go on.', 409);
  if (!startsOver(run)) return live.followup(id, { input: retryInput });
  if (engine.stopping) throw new InputError('Server is stopping', 503);
  for (const key of leftovers) delete run[key];
  Object.assign(run, { status: 'queued', attempt: 0 });
  engine.event(run, 'queued', 'Tried again. The agent had not started on this yet.');
  engine.store.save(); queueMicrotask(() => engine.pump());
  return run;
}
