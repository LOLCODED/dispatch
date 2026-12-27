export { connectService, quitServices, runningEndpoint } from '../../src/devices/local-services.mjs';

const shownJobs = 3;
function goesOn(jobs) {
  if (!jobs.length) return '';
  const rest = jobs.length - shownJobs, names = jobs.slice(0, shownJobs).join(', ');
  return ` This keeps going in the background: ${names}${rest > 0 ? ` and ${rest} more` : ''}.`;
}

export function quitWarning({ running, working, jobs = [] }) {
  const effects = [running && `end ${running} live terminal${running === 1 ? '' : 's'}`, working && 'interrupt work in progress'].filter(Boolean);
  return `Quitting will ${effects.join(' and ')}. Unsaved work may be lost. Close the window instead to keep work running.${goesOn(jobs)}`;
}
