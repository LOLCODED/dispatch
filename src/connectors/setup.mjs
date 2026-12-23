import { InputError } from '../engine.mjs';
import { delivers } from './contract.mjs';

const withSetup = service => service.registry.list.filter(connector => connector.setup);
const isOn = (service, { id }) => service.global[id]?.enabled === true;

const startsHere = (service, { id, starter }) => starter && service.inUse(service.projects(), id) ? { starter: starter.label } : {};
const isAdded = (service, { id }) => !service.registry.builtIn.has(id);

// The same words as for agents: missing, connect (ready, but turned off), login or ready. Without setup steps to offer,
// one that is not ready says only that it needs a check.
async function stateOf(service, connector) {
  const { available, authenticated } = await service.probe(connector);
  if (!connector.setup && !(available && authenticated)) return 'check';
  if (!available) return 'missing';
  if (!authenticated) return 'login';
  return isOn(service, connector) ? 'ready' : 'connect';
}

export function connectionStates(service, platform = process.platform) {
  return Promise.all(withSetup(service).map(async connector => {
    const { install, tool, guide, folder, signInHelp = null } = connector.setup;
    return { id: connector.id, name: connector.name, icon: connector.icon ?? null, state: await stateOf(service, connector), command: install[platform] ?? null, tool, guide, folder, signInHelp };
  }));
}

export function setupStep(service, id, step, platform = process.platform) {
  const connector = withSetup(service).find(item => item.id === id);
  if (!connector) throw new InputError('Choose a connection.');
  const { install, signIn, guide } = connector.setup;
  if (step === 'login') return { command: signIn, name: `Sign in to ${connector.name}` };
  if (step !== 'install') throw new InputError('Choose a setup step.');
  if (!install[platform]) throw new InputError(`Install it by hand: ${guide}`);
  return { command: install[platform], name: `Install ${connector.setup.tool}` };
}

// Connections and added connectors belong to a device. Another device sees their names and switches, never a folder.
export const connectionSwitches = service => service.registry.list.filter(connector => connector.setup || isAdded(service, connector))
  .map(connector => ({ id: connector.id, name: connector.name, icon: connector.icon ?? null, on: isOn(service, connector), ...(delivers(connector) && { delivers: true }), ...(isAdded(service, connector) && { added: true }), ...startsHere(service, connector) }));

// What other devices see. A connection that is off here is not asked about.
export const describeConnections = service => Promise.all(connectionSwitches(service).map(async connection => ({ ...connection, state: connection.on ? await stateOf(service, service.registry.get(connection.id)) : 'off' })));
