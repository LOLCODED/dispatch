export { connectService, quitServices, runningEndpoint } from '../../src/devices/local-services.mjs';

export function quitWarning({ running, working }) {
  const effects = [running && `end ${running} live terminal${running === 1 ? '' : 's'}`, working && 'interrupt work in progress'].filter(Boolean);
  return `Quitting will ${effects.join(' and ')}. Unsaved work may be lost. Close the window instead to keep work running.`;
}
