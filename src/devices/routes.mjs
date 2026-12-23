import { hostname } from 'node:os';
import { InputError } from '../engine.mjs';
import { appProfiles } from './app-profiles.mjs';
import { removalReport } from './removal.mjs';

const manageActions = new Set(['pair', 'devices', 'requests', 'approve', 'decline', 'revoke', 'rename', 'access']);

function manage({ host, servers }, input) {
  if (!manageActions.has(input.action)) throw new InputError('Choose a device action.');
  if (host) return host.control(input);
  const server = servers.find(input.origin);
  if (!server) throw new InputError('Choose one of your servers.', 404);
  return servers.remote(server).call('devices', input);
}

async function runHere({ servers, live }, id) {
  const row = servers.take(id), { input, kind, shared, access, execution, files, images } = row.body;
  try {
    const run = await live.create({ input, projectId: 'auto', kind: kind === 'auto' ? undefined : kind, execution: execution ?? 'auto', files, images, ...(access && kind !== 'answer' && { access }) },
      { director: true, conversational: kind === 'auto', ownerAccess: kind !== 'answer', ...(shared && { shared }) });
    live.engine.store.save();
    return { run: run.id };
  } catch (error) { servers.restore(row); throw error; }
}

// A one-time link signs the server's own screen in without a second approval, if this computer may manage it.
async function screenAddress({ servers }, { origin }) {
  const server = servers.find(origin);
  if (!server || !servers.known.get(origin)?.me.access.includes('manage')) return { url: origin };
  const { link } = await servers.remote(server).call('devices', { action: 'pair', access: 'full', forName: server.name });
  return { url: link };
}

const joinActions = { cancel: joining => joining.cancel(), combine: joining => joining.combine() };

async function chatAction(devices, id, { action, origin, ...input }) {
  const { servers } = devices;
  if (action === 'move') return origin ? servers.move(id, origin) : runHere(devices, id);
  if (action === 'cancel') return servers.cancel(id);
  if (['answer', 'clone', 'choose', 'stop'].includes(action)) return servers.act(id, { ...input, kind: action });
  throw new InputError('Choose what to do with this chat.');
}

// The devices a chat can run on, seen from this computer, and who may use the server when this is one.
export async function devicesRoute(devices, req, path, readBody, limit) {
  if (!path.startsWith('/api/devices')) return;
  const { servers, joining, sync } = devices;
  if (req.method === 'GET' && path === '/api/devices') return [200, overview(devices)];
  if (req.method === 'GET' && path === '/api/devices/removal' && !sync.host) return [200, await removalReport(devices)];
  if (req.method !== 'POST') return;
  const chat = path.match(/^\/api\/devices\/chats(?:\/([a-f0-9-]{36}))?$/), input = await readBody(req, chat && !chat[1] ? limit : undefined);
  if (path === '/api/devices/manage') return [200, await manage(devices, input)];
  if (sync.host) throw new InputError('Do this on the computer you want to connect.', 409);
  if (path === '/api/devices/join') return [200, await (input.code ? joining.withCode(input) : joining.ask(input))];
  if (path === '/api/devices/joining' && Object.hasOwn(joinActions, input.action)) return [200, joinActions[input.action](joining)];
  if (path === '/api/devices/forget') return [200, await servers.forget(input.origin)];
  if (path === '/api/devices/screen') return [200, await screenAddress(devices, input)];
  if (chat?.[1]) return [200, await chatAction(devices, chat[1], input)];
  if (chat) return [201, await servers.submit(input)];
}

export function overview({ servers, joining, sync, host, live }) {
  if (host) return { server: { name: sync.device.name, origin: host.origin.origin, runs: sync.limit, account: live.settingsRegistry.get('devices.account') }, asks: host.requests.list() };
  return { servers: servers.overview(), screens: servers.screens(), chats: servers.chats(), profiles: appProfiles(sync.engine.dataDir).profiles, joining: joining.status().joining, suggestedName: hostname().slice(0, 60) };
}
