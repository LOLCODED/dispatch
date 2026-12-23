import { InputError } from '../engine.mjs';
import { providerStates } from '../provider-setup.mjs';

const settings = ['devices.name', 'devices.account', 'devices.runs'];

// What the setup command on the server itself may read and change. It runs as the account that owns the server.
export async function hostSetup({ live, terminals }, { action, key, value, id }) {
  const registry = live.settingsRegistry;
  if (action === 'set') {
    if (!settings.includes(key)) throw new InputError('Choose a server setting.');
    return registry.set(key, value);
  }
  if (action === 'enable') { await live.setProvider({ id, enabled: true }); return { enabled: true }; }
  if (action !== 'status') throw new InputError('Choose a setup action.');
  return { settings: Object.fromEntries(settings.map(name => [name, registry.get(name)])), providers: await providerStates(terminals, { refresh: true }) };
}
