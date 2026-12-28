import { InputError } from '../engine.mjs';
import { serve, servedAt, serveCommand, sudoFirst, whoami } from './network.mjs';
import { lookAround, refusePublic, share } from './routes.mjs';

// Lets the owner's other devices find this one. Tailscale is asked directly, and only where that needs a password does the
// owner get the command. What Tailscale already serves for something else is never replaced.
export async function openUp(devices) {
  const { device, door, network, send, headless, execute } = devices;
  if (headless) return { open: true, address: door?.access?.origin.origin ?? device.address };
  if (device.reachable && await whoami(device.address, { send })) return { open: true, address: device.address };
  await lookAround(devices);
  const address = device.reachable ? device.address : network.suggested;
  if (!address) throw new InputError('This device has no private address. Tailscale has to be installed, running and signed in here first.', 409);
  await refusePublic(address, execute);
  const target = await servedAt(address, execute);
  const here = `http://127.0.0.1:${device.port}`;
  if (target && target !== here && target !== `http://127.0.0.1:${device.data.served}`) throw new InputError(`Tailscale already uses ${new URL(address).host} for something else here (${target}), so dispatch left it alone. Turn that off in Tailscale if you do not need it, then try again.`, 409);
  if (target !== here) {
    const { done, link } = await serve(device.port, execute);
    if (!done) return { open: false, address, command: sudoFirst(serveCommand(device.port)), problem: link ? `Tailscale first wants HTTPS turned on for your network: ${link}` : 'Tailscale needs your permission on this device.', ...(link && { link }) };
    device.update({ served: device.port });
  }
  await share(devices, { on: true, address });
  return { open: true, address };
}

// The owner's answer, on this device, to one of their others that asked through a device both are connected to.
export async function answerCall(devices, { origin, id, action }) {
  const server = devices.servers.find(origin);
  if (!server) throw new InputError('Choose one of your devices.', 404);
  if (!['open', 'decline'].includes(action)) throw new InputError('Choose open or decline.');
  await devices.servers.meet(server);
  if (!devices.servers.overview().find(item => item.origin === origin).calls.some(call => call.id === id)) throw new InputError('This request expired or was withdrawn.', 409);
  const opened = action === 'open' ? await openUp(devices) : null;
  if (opened && !opened.open) return opened;
  const { state } = await devices.servers.remote(server).call('answer', { id, ...(opened && { origin: opened.address }) });
  devices.servers.schedule(0);
  return { state };
}

// Devices that are connected to a device this one manages, by the name they have there.
export async function neighbours({ servers, device }) {
  const managed = servers.overview().filter(({ online, revoked, access }) => online && !revoked && access.includes('manage'));
  const lists = await Promise.all(managed.map(async ({ origin, name }) => {
    try { return (await servers.remote(servers.find(origin)).call('neighbours', {})).map(item => ({ ...item, via: origin, viaName: name })); } catch (error) { if (!error.status) throw error; return error.unsupported ? { older: name } : []; }
  }));
  return { found: lists.filter(Array.isArray).flat().filter(({ name }) => name !== device.name), older: lists.filter(list => list.older).map(({ older }) => older) };
}
