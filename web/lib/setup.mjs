import { setupChoices } from '../../src/setup-choices.mjs';

export { setupChoices };
export const setupTitle = ({ name, device }) => `Set up ${name} on ${device}`;
export const finishedSetups = run => (run.interactions ?? []).filter(item => item.setup && item.status !== 'pending');
export function setupOutcome({ status, answers }) {
  if (status !== 'answered') return ['quiet', 'Not done'];
  return { [setupChoices.ready]: ['good', 'Set up'], [setupChoices.decline]: ['quiet', 'Not now'] }[answers?.setup] ?? ['quiet', 'You answered instead'];
}
