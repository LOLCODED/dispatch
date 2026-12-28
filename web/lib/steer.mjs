export const steerActions = {
  message: { title: steer => `Tell “${steer.title}”`, go: 'Send it', done: 'Sent' },
  stop: { title: steer => `Stop “${steer.title}”`, go: 'Stop it', done: 'Stopped' },
  stopJob: { title: steer => `Stop “${steer.job.name}”`, go: 'Stop the job', done: 'Stopped' },
  retryJob: { title: steer => `Try “${steer.job.name}” again`, go: 'Try it again', done: 'Started again' },
};

// What the click means for work that is going on there.
export function steerEffect({ action, working }) {
  if (action === 'message') return working ? 'It is working now. This ends what it is doing and gives it these words. Its background jobs go on.' : '';
  return { stop: 'What it did so far stays. Its background jobs go on.', stopJob: 'What it did so far stays.', retryJob: 'The same command starts from the beginning.' }[action];
}

export function steerOutcome({ action, state }, status) {
  if (state === 'done') return ['good', steerActions[action].done];
  if (state === 'declined') return ['quiet', 'Not now'];
  if (state === 'replied') return ['quiet', 'You answered instead'];
  return status === 'pending' ? null : ['quiet', status === 'answered' ? 'It did not work' : 'Not done'];
}
export const finishedSteers = run => (run.interactions ?? []).filter(item => item.steer && item.status !== 'pending');
