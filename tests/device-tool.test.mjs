import assert from 'node:assert/strict';
import test from 'node:test';
import { onPublicInternet, silentComputers } from '../src/devices/network.mjs';
import { PairRequests } from '../src/devices/pairing.mjs';
import { computer, home, origin, serverProcess } from './device-double.mjs';

const slow = { timeout: 60_000 }, signal = new AbortController().signal, host = new URL(origin).host;
// What the Tailscale command says: the server answers, a phone is off.
const network = (more = {}) => async (command, args, { onStdout }) => {
  onStdout(JSON.stringify(args[0] === 'status' ? { BackendState: 'Running', Self: { DNSName: 'laptop.example.test.' }, Peer: { a: { Online: true, OS: 'linux', DNSName: `${host}.` }, c: { Online: false, OS: 'iOS', DNSName: 'phone.example.test.' } }, ...more.status } : more.served ?? {}));
  return { exitCode: 0 };
};

async function setup(t, { reply = 'Send the request', ...more } = {}) {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop', { execute: network(more) }), { live } = laptop, run = { id: 'asking', director: true }, cards = [];
  live.interactions.request = async (_, { questions: [question] }) => { cards.push(question); return { answers: { devices: { answers: [reply] } } }; };
  live.deviceTool.waitMs = 20;
  return { server, laptop, live, run, cards, use: args => live.deviceTool.call(run, args, { signal }) };
}
const asked = (laptop, server) => laptop.until(async () => (await server.control({ action: 'requests' }))[0], 'the request arrives');

test('an agent connects a device after one yes here and an approval there, and then only reads', slow, async t => {
  const { server, laptop, live, run, cards, use } = await setup(t), { id: chat } = await server.tell({ ask: 'hold on, the key is ghp_0123456789abcdefghijklmnopqrstuvwxyzAB', project: true });
  assert.deepEqual((await use({ action: 'look' })).found, [{ name: 'Shed' }]);
  const connecting = use({ action: 'connect', device: 'shed' }), request = await asked(laptop, server), { joining } = await laptop.devices();
  assert.deepEqual([request.wants, joining.wants, joining.number], [['read'], ['read'], request.number]); assert.match(cards[0].question, /Ask Shed to let this computer read its chats/);
  assert.equal((await laptop.devices()).servers.length, 0, 'nothing is connected before the approval');
  await server.control({ action: 'approve', id: request.id, access: request.wants });
  assert.deepEqual(await connecting, { connected: true, name: 'Shed', allows: ['read'] }); assert.equal((await laptop.devices()).joining, null);
  const { found } = await live.chatReader.find(run, 'hold'), read = await live.chatReader.read(run, { ref: found.find(item => item.ref.endsWith(chat)).ref }); assert.match(read.messages[0].text, /hold on/);
  const visit = (path, options) => live.deviceTool.devices.servers.remote(live.deviceTool.devices.servers.find(origin)).visit(path, { method: 'GET', ...options });
  assert.doesNotMatch(await (await visit(`/api/conversations/${chat}`)).text(), /ghp_0123/, 'a secret is removed before it leaves that device');
  for (const path of ['/api/workspace', '/api/cli-sessions', `/api/runs/${chat}/export`, '/api/conversations/../workspace', '/api/conversations/cli/x/y', '/api/jobs']) assert.equal((await visit(path)).status, 403, path);
  assert.equal((await visit(`/api/conversations/${chat}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
  await assert.rejects(live.deviceTool.devices.servers.remote(live.deviceTool.devices.servers.find(origin)).call('run', {}), /not been allowed/);
  assert.deepEqual((await use({ action: 'connect', device: 'Shed' })).allows, ['read'], 'asking again changes nothing');
  const [device] = await server.control({ action: 'devices' }); await server.control({ action: 'revoke', id: device.id });
  assert.equal((await visit('/api/conversations')).status, 401);
});

test('a no here sends nothing, a no there connects nothing, and an unknown name is refused', slow, async t => {
  const no = await setup(t, { reply: 'No' }); assert.equal((await no.use({ action: 'connect', device: 'Shed' })).connected, false); assert.deepEqual(await no.server.control({ action: 'requests' }), []);
  for (const device of ['https://evil.example', 'server.example.test', '']) await assert.rejects(no.use({ action: 'connect', device }), /No device of that name/);
  await assert.rejects(no.use({ action: 'approve' }), /look, connect or open/);
  const { server, laptop, use } = await setup(t), connecting = use({ action: 'connect', device: 'Shed', wants: 'run' }), request = await asked(laptop, server);
  assert.deepEqual(request.wants, ['read', 'run']); await server.control({ action: 'decline', id: request.id });
  assert.match((await connecting).note, /declined/); assert.equal((await laptop.devices()).servers.length, 0);
});

test('opening needs a yes, hands over the command, and never uses a public address', slow, async t => {
  const { laptop, cards, use } = await setup(t, { reply: 'Open it' }), first = await use({ action: 'open' });
  assert.equal(first.open, false); assert.match(first.command, /serve --bg http:\/\/127\.0\.0\.1:\d+$/); await use({ action: 'open' }); assert.equal(cards.length, 1, 'one yes is enough'); assert.equal((await laptop.devices()).self.reach === 'on', false);
  const open = await setup(t, { reply: 'Open it', served: { AllowFunnel: { 'laptop.example.test:443': true } } }); await assert.rejects(open.use({ action: 'open' }), /public internet/);
  assert.equal((await open.laptop.call('/api/devices/share', { on: true, address: 'https://laptop.example.test' })).status, 400);
  const refused = await setup(t, { reply: 'No' }); assert.equal((await refused.use({ action: 'open' })).open, false);
});

test('a request can never ask to manage, and who may use the tool is limited', async t => {
  const requests = new PairRequests(), ask = wants => requests.ask({ name: 'X', kind: 'computer', tokenDigest: String(requests.requests.size).padStart(64, 'a'), wants }).wants;
  assert.deepEqual(ask(['manage', 'read', home]), ['read']); assert.equal(ask('manage'), undefined); assert.equal(ask(undefined), undefined);
  assert.equal(await onPublicInternet(origin, network({ served: { Foreground: { x: { AllowFunnel: { [`${host}:443`]: true } } } } })), true); assert.equal(await onPublicInternet(origin, network()), false);
  assert.deepEqual(silentComputers({ Peer: { a: { Online: true, OS: 'macOS', DNSName: 'mac.example.test.' }, b: { Online: true, OS: 'iOS', DNSName: 'phone.example.test.' }, c: { Online: false, OS: 'linux', DNSName: 'old.example.test.' } } }, []), ['mac']);
});
