const outcomes = {
  self: ['good', 'You ran it yourself'], declined: ['quiet', 'Not now'], replied: ['quiet', 'You answered instead'],
};

// How a command that is over reads in the chat. One the agent never got an answer about was cut off with it.
export function commandOutcome({ state, worked, stopped }, status) {
  if (status !== 'answered') return state === 'waiting' ? null : ['quiet', 'Stopped with the agent'];
  if (outcomes[state]) return outcomes[state];
  return stopped ? ['quiet', 'You stopped it'] : worked ? ['good', 'Done'] : ['bad', 'It did not work'];
}

export const finishedCommands = run => (run.interactions ?? []).filter(item => item.command && item.status !== 'pending' && commandOutcome(item.command, item.status));

export const firstSentence = text => String(text ?? '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim().match(/^.+?[.!?](?=\s|$)|^.+/)?.[0].replace(/\.$/, '') ?? '';
