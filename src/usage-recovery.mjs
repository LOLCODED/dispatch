export const retryUsageInput = 'Continue the original task from the existing changes. Finish the work and verify the result.';

// Give a fresh session the newest operator instructions first when selecting what fits.
export function usageHandover(previous, findRun, latestInput) {
  const recent = [];
  let remaining = 6000;
  for (let run = previous, depth = 0; run && depth < 8 && remaining > 0; run = findRun(run.previousRunId), depth++) {
    for (const request of (run.interactions ?? []).slice().reverse()) {
      if (request.status !== 'answered') continue;
      for (const question of (request.questions ?? []).slice().reverse()) {
        const answer = request.answers?.[question.id];
        if (typeof answer === 'string' && answer.trim()) add(`Question: ${question.question.slice(0, 300)}\nOperator reply: ${answer.slice(0, 1200)}`);
      }
    }
    if (run.previousRunId && run.input && run.input !== latestInput && run.input !== retryUsageInput) add(`Operator follow-up: ${run.input.slice(0, 2500)}`);
  }
  function add(entry) {
    if (remaining <= 0) return;
    const capped = entry.slice(0, remaining);
    recent.push(capped); remaining -= capped.length + 2;
  }
  return recent.reverse().join('\n\n');
}
