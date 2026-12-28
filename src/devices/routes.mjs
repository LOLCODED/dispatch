import { InputError } from '../engine.mjs';
import { appProfiles, contentsText, switcherProfiles } from './app-profiles.mjs';
import { doorPort } from './this-device.mjs';
import { freePort, nearbyDevices, onPublicInternet, ownAddress, serveCommand, silentComputers, tailscaleStatus } from './network.mjs';
import { nameProfile, openProfile } from './opening.mjs';
import { answerCall } from './opening-up.mjs';
import { connectionSwitches } from '../connectors/setup.mjs';
import { contentsOf, removalReport } from './removal.mjs';
import { updateHere } from '../updates/device-updates.mjs';

const manageActions = new Set(['pair', 'devices', 'requests', 'approve', 'decline', 'revoke', 'rename', 'access']);

function manage({ link, servers }, { origin, ...input }) {
  if (!manageActions.has(input.action)) throw new InputError('Choose a device action.');
  if (!origin) return link.call('manage', input);
  const server = servers.find(origin);
  if (!server) throw new InputError('Choose one of your devices.', 404);
  return servers.remote(server).call('devices', input).finally(() => servers.schedule(0));
}

async function runHere({ servers, live }, id) {
  const row = servers.take(id), { input, kind, shared, access, afk, execution, files, images } = row.body;
  try {
    const run = await live.create({ input, projectId: 'auto', kind: kind === 'auto' ? undefined : kind, execution: execution ?? 'auto', files, images, afk, ...(access && kind !== 'answer' && { access }) },
      { director: true, conversational: kind === 'auto', ownerAccess: kind !== 'answer', ...(shared && { shared }) });
    live.engine.store.save();
    return { run: run.id };
  } catch (error) { servers.restore(row); throw error; }
}

// A one-time link signs that device's own screen in without a second approval, if this computer may manage it.
async function screenAddress({ servers }, { origin, show }) {
  const server = servers.find(origin);
  if (!server || !servers.known.get(origin)?.me?.access.includes('manage')) return { url: origin };
  const { link } = await servers.remote(server).call('devices', { action: 'screen', ...(show && { show }) });
  return { url: link };
}

// Turns a connection such as a code host on or off, on this device or a connected one.
async function setConnection({ servers, sync }, { origin, id, on }) {
  if (!origin) return sync.details.setConnection({ id, on });
  const server = servers.find(origin);
  if (!server) throw new InputError('Choose one of your devices.', 404);
  const connection = await servers.remote(server).call('connection', { id, on });
  servers.schedule(0);
  return connection;
}

async function chatAction(devices, id, { action, origin, ...input }) {
  const { servers } = devices;
  if (action === 'move') return origin ? servers.move(id, origin) : runHere(devices, id);
  if (action === 'cancel') return servers.cancel(id);
  if (['answer', 'message', 'clone', 'choose', 'stop'].includes(action)) return servers.act(id, { ...input, kind: action });
  throw new InputError('Choose what to do with this chat.');
}

// Looked up only while someone sets up or connects a device, never in the background.
export async function lookAround(devices) {
  const { device, network, send } = devices, status = await tailscaleStatus(devices.execute);
  if (!device.reachable) { const port = await freePort(devices.firstPort ?? doorPort); if (port !== device.port) device.update({ port }); }
  const answering = await nearbyDevices(status, { send });
  network.suggested = ownAddress(status);
  network.command = serveCommand(device.port);
  network.nearby = answering.filter(found => found.id !== device.id);
  network.others = silentComputers(status, answering);
  return network;
}

export async function refusePublic(address, execute) {
  if (await onPublicInternet(String(address ?? ''), execute).catch(() => false)) throw new InputError('This address is open to the public internet through Tailscale Funnel. Turn Funnel off for it first.');
}
export async function share({ link, execute }, { on, address }) {
  if (on === true) await refusePublic(address, execute);
  return link.call('share', { on: on === true, address });
}

async function keepOn({ sync, servers }, { keepOn: origin }) {
  if (!origin) return sync.moveHere();
  const server = servers.find(origin);
  if (!server) throw new InputError('Choose one of your devices.', 404);
  return sync.moveTo(server);
}

// One device or several, this one included. Each of the others is asked to update itself; no code goes from here to there.
function update({ updates, everywhere }, { action, origins, origin, self, now }) {
  if (action === 'start') { everywhere.start({ origins, self: self === true, now: now === true })?.catch(error => console.error('Updating devices:', error)); return everywhere.status(); }
  if (action === 'cancel') return everywhere.cancel({ origin });
  if (action === 'dismiss') return everywhere.dismiss();
  return updateHere(updates, { action });
}

const actions = {
  update,
  manage, diff: ({ servers }, input) => servers.diff(input), repository: ({ copies }, input) => copies.add(input), connection: setConnection, share, nearby: lookAround, profile: keepOn, open: openProfile, name: nameProfile, made: ({ servers }, input) => servers.made.act(input),
  join: ({ joining }, input) => joining.join(input), joining: ({ joining }) => joining.cancel(), forget: ({ servers }, { origin }) => servers.forget(origin), screen: screenAddress, call: answerCall,
};

// Everything about devices, seen from this computer, the same on each of them.
export async function devicesRoute(devices, req, path, readBody, limit) {
  if (!path.startsWith('/api/devices')) return;
  const name = path.slice('/api/devices/'.length);
  if (req.method === 'GET' && name === '') return [200, await overview(devices)];
  if (req.method === 'GET' && name === 'panel') return [200, switcherProfiles(await overview(devices))];
  if (req.method === 'GET' && name === 'removal') return [200, await removalReport(devices)];
  if (req.method !== 'POST') return;
  const chat = path.match(/^\/api\/devices\/chats(?:\/([a-f0-9-]{36}))?$/), input = await readBody(req, chat && !chat[1] ? limit : undefined);
  if (Object.hasOwn(actions, name)) return [200, await actions[name](devices, input)];
  if (chat?.[1]) return [200, await chatAction(devices, chat[1], input)];
  if (chat) return [201, await devices.servers.submit(input)];
}

function selfView({ device, network, live, updates }, kept, problem, repositories) {
  const command = network.suggested && serveCommand(device.port);
  return { name: device.name, update: updates.status(), account: device.account, staysOn: device.staysOn, runs: device.runs, repositories, connections: connectionSwitches(live.connectors), reach: device.reachable ? 'on' : command ? 'ready' : 'off', address: device.address, suggested: network.suggested ?? null, command: command ?? null, problem, profiles: kept.map(({ id, name, detail }) => ({ id, name, detail })) };
}

function currentView(devices, profile, openOn) {
  const { sync, device } = devices, { state, problem, waiting } = sync.status(), others = profile.keptOn ? sync.peers?.openOn ?? [] : openOn[profile.id] ?? [];
  const names = [{ name: device.name, here: true }, ...(profile.keptOn && sync.peers ? [{ name: sync.peers.server.name, online: true }] : []), ...others.filter(item => item.id !== sync.config?.deviceId)];
  return { ...profile, contents: contentsText(contentsOf(devices)), openOn: names, status: state === 'problem' ? problem.message : waiting ? `${waiting} changes waiting to be sent` : 'Up to date' };
}

export async function overview(devices, { away = false } = {}) {
  const { servers, joining, sync, device, link, network } = devices, { asks, openOn, problem } = await link.status(), profiles = appProfiles(sync.engine.dataDir), repositories = await sync.remotesByProject();
  return {
    self: selfView(devices, profiles.filter(profile => !profile.keptOn), problem, repositories), copies: devices.copies.list(), nearby: network.nearby, asks, updating: devices.everywhere.status(), servers: servers.overview(), made: servers.made.list(), chats: servers.chats(), joining: joining.status().joining,
    profiles: profiles.map(profile => profile.current ? currentView(devices, profile, openOn) : profile), ...(away && { server: { name: device.name, origin: device.address } }),
  };
}
