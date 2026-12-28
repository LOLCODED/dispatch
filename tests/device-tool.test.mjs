import assert from 'node:assert/strict';
import test from 'node:test';
import { Calls, callMs } from '../src/devices/calls.mjs';
import { blockedByRules, onPublicInternet, silentComputers } from '../src/devices/network.mjs';
import { PairRequests } from '../src/devices/pairing.mjs';
import { computer, home, origin, sendTo, serverProcess } from './device-double.mjs';

const slow = { timeout: 60_000 }, signal = new AbortController().signal, host = new URL(origin).host;
// What the Tailscale command says: the server answers, a phone is off.
const network = (more = {}) => async (command, args, { onStdout }) => {
  if (args[0] === 'serve' && args[1] === '--bg') { more.serving?.push(args[2]); onStdout(more.says ?? ''); return { exitCode: more.serving ? 0 : 1 }; }
  if (args[0] === 'ping') return { exitCode: (more.answers?.[args.at(-1)] ?? []).includes(args[1]) ? 0 : 1 };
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
  await assert.rejects(no.use({ action: 'approve' }), /look, connect, open or setUp/);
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

test('a computer that only Tailscale rules keep away is told apart from one that is closed', slow, async t => {
  const execute = network({ answers: { mac: ['--tsmp'], pi: ['--tsmp', '--icmp'] } });
  assert.deepEqual(await blockedByRules(['mac', 'pi', 'gone'], execute), ['mac']);
  const peers = { status: { Peer: { m: { Online: true, OS: 'macOS', DNSName: 'mac.example.test.' } } }, answers: { mac: ['--tsmp'] } }, { live, use } = await setup(t, peers);
  live.deviceTool.devices.send = async () => { throw new Error('silent'); };
  const found = await use({ action: 'look' });
  assert.deepEqual([found.withoutAnswer, found.blockedByTailscale], [['mac'], ['mac']]); assert.match(found.fix, /"autogroup:self"\], "ip": \["tcp:443"\]/);
});

// A desk that manages the server, and a laptop on it that is not open. The laptop's own address answers once it is open.
async function shared(t, { access = ['manage'], laptop: more = {}, blocked = false, reply = 'Send the request' } = {}) {
  const server = await serverProcess(t), mine = 'https://laptop.example.test', state = {}, serving = [];
  const reach = () => async (address, options) => {
    if (!address.startsWith(mine)) return sendTo(server)(address, options);
    if (!state.laptop?.http.devices.door.access) throw Object.assign(new Error('closed'), { cause: { code: 'ECONNREFUSED' } });
    const { port } = state.laptop.http.devices.device; return sendTo({ port }, { host: new URL(mine).host })(address, options);
  };
  const peers = self => ({ status: { Self: { DNSName: `${self}.example.test.` }, Peer: { a: { Online: true, OS: 'linux', DNSName: `${host}.` }, ...(self === 'desk' && !blocked && { l: { Online: true, OS: 'macOS', DNSName: 'laptop.example.test.' } }) } } });
  const laptop = state.laptop = await computer(t, server, 'Laptop', { send: reach(), execute: network({ ...peers('laptop'), serving, ...more }) }), desk = await computer(t, server, 'Desk', { send: reach(), execute: network({ ...peers('desk'), answers: blocked ? { 'laptop.example.test': ['--tsmp'] } : {} }) });
  for (const item of [laptop, desk]) await item.call('/api/settings', { key: 'devices.name', value: item.name }); await laptop.join(['read']); await desk.join(access);
  const run = { id: 'asking', director: true }, cards = [], { live } = desk, controller = new AbortController();
  live.interactions.request = async (_, { questions: [question] }) => { cards.push(question); return { answers: { devices: { answers: [reply] } } }; };
  live.deviceTool.waitMs = 20;
  const use = args => live.deviceTool.call(run, args, { signal: controller.signal }), called = () => laptop.until(async () => (await laptop.devices()).servers[0]?.calls[0], 'the call arrives');
  return { server, laptop, desk, cards, serving, controller, use, called, answer: (id, action) => laptop.call('/api/devices/call', { origin, id, action }) };
}

test('a closed device is asked through a shared one, opens with one click there, and still approves by number', slow, async t => {
  const { laptop, desk, cards, serving, use, called, answer } = await shared(t), look = await use({ action: 'look' });
  assert.deepEqual(look.askedThrough.map(({ name, through }) => [name, through]), [['Laptop', 'Shed']]); assert.deepEqual(look.found, []);
  const connecting = use({ action: 'connect', device: 'laptop' }), call = await called();
  assert.deepEqual([call.name, call.wants], ['Desk', ['read']]); assert.match(cards[0].question, /Shed passes the request on/); assert.equal((await laptop.devices()).self.reach === 'on', false, 'nothing opens before the click');
  assert.deepEqual((await answer(call.id, 'open')).body, { state: 'open' }); assert.equal(serving.length, 1);
  const ask = await laptop.until(async () => (await laptop.devices()).asks[0], 'the numbered request arrives'), { joining } = await desk.devices();
  assert.deepEqual([ask.name, ask.number, ask.wants], ['Desk', joining.number, ['read']]); assert.equal((await desk.devices()).servers.length, 1, 'opening alone connects nothing');
  assert.equal((await laptop.call('/api/devices/manage', { action: 'approve', id: ask.id, access: ask.wants })).status, 200);
  assert.deepEqual(await connecting, { connected: true, name: 'Laptop', allows: ['read'] }); assert.equal(cards.length, 1, 'one question on the asking side');
  assert.equal((await answer(call.id, 'open')).status, 409, 'a call is answered once'); assert.deepEqual((await laptop.devices()).servers[0].calls, []);
  assert.equal((await use({ action: 'look' })).askedThrough, undefined);
});

test('a call ends when it is declined, withdrawn or not wanted, and leaves nothing open', slow, async t => {
  const { laptop, serving, controller, use, called, answer } = await shared(t), first = use({ action: 'connect', device: 'Laptop' });
  assert.deepEqual((await answer((await called()).id, 'decline')).body, { state: 'declined' }); assert.match((await first).note, /declined on Laptop/);
  await laptop.until(async () => !(await laptop.devices()).servers[0].calls.length, 'the card leaves');
  assert.equal((await answer('0123456789abcdef', 'open')).status, 409); assert.equal((await answer('0123456789abcdef', 'other')).status, 400); assert.equal((await laptop.devices()).self.reach === 'on', false, 'an old card opens nothing');
  const second = use({ action: 'connect', device: 'Laptop' }); second.catch(() => {}); await called(); controller.abort(); await assert.rejects(second, /Stopped waiting/);
  await laptop.until(async () => !(await laptop.devices()).servers[0].calls.length, 'a withdrawn call leaves');
  const no = await shared(t, { reply: 'No' }); assert.equal((await no.use({ action: 'connect', device: 'Laptop' })).connected, false); assert.deepEqual((await no.laptop.devices()).servers[0].calls, []); assert.deepEqual(serving, []);
});

test('a port that was taken since dispatch set Tailscale up is replaced, and only then', slow, async t => {
  const served = {}, { laptop, serving, controller, use, called, answer } = await shared(t, { laptop: { served } }), waiting = use({ action: 'connect', device: 'Laptop' }), { device } = laptop.http.devices; waiting.catch(() => {});
  const { id } = await called(), at = port => { served.Web = { 'laptop.example.test:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } }; };
  at(9); assert.equal((await answer(id, 'open')).status, 409); assert.deepEqual(serving, []);
  device.update({ served: 9 }); assert.deepEqual((await answer(id, 'open')).body, { state: 'open' }); assert.deepEqual(serving, [`http://127.0.0.1:${device.port}`]); assert.equal(device.data.served, device.port);
  controller.abort(); await assert.rejects(waiting);
});

test('stopping while an answer is on its way still takes the card back', slow, async t => {
  const { desk, laptop, controller, use, called } = await shared(t), { servers } = desk.http.devices, remote = servers.remote.bind(servers);
  servers.remote = server => { const real = remote(server), call = real.call.bind(real); real.call = async (path, data) => { const answer = await call(path, data); if (path === 'called' && globalThis.stopNow) { globalThis.stopNow = false; controller.abort(); } return answer; }; return real; };
  const waiting = use({ action: 'connect', device: 'Laptop' }); waiting.catch(() => {}); await called(); globalThis.stopNow = true;
  await assert.rejects(waiting, /Stopped waiting/); await laptop.until(async () => !(await laptop.devices()).servers[0].calls.length, 'the card leaves');
});

test('a device that may not manage the shared one sees nobody and calls nobody', slow, async t => {
  const { desk, laptop, use } = await shared(t, { access: ['read', 'run'] }); assert.equal((await use({ action: 'look' })).askedThrough, undefined);
  await assert.rejects(use({ action: 'connect', device: 'Laptop' }), /No device of that name/);
  const remote = desk.http.devices.servers.remote(desk.http.devices.servers.find(origin));
  await assert.rejects(remote.call('neighbours', {}), /not been allowed/); await assert.rejects(remote.call('call', { to: 'x' }), /not been allowed/);
  assert.deepEqual((await laptop.devices()).servers[0].calls, []);
});

test('Tailscale refusing, being used for something else or keeping the two apart is said, and changes nothing', slow, async t => {
  const link = 'https://login.tailscale.com/f/serve?node=abc', needs = await shared(t, { laptop: { serving: undefined, says: `Serve is not enabled. Visit:\n ${link}\n` } }), waiting = needs.use({ action: 'connect', device: 'Laptop' }); waiting.catch(() => {});
  const { id } = await needs.called(), { body } = await needs.answer(id, 'open'); assert.equal(body.open, false); assert.equal(body.link, link); assert.match(body.command, /serve --bg http:\/\/127/); assert.equal((await needs.laptop.devices()).servers[0].calls.length, 1, 'it can be tried again');
  needs.controller.abort(); await assert.rejects(waiting);
  const used = await shared(t, { laptop: { served: { Web: { 'laptop.example.test:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8096' } } } } } } }), busy = used.use({ action: 'connect', device: 'Laptop' }); busy.catch(() => {});
  const refused = await used.answer((await used.called()).id, 'open'); assert.equal(refused.status, 409); assert.match(refused.body.error, /8096.*left it alone/); assert.deepEqual(used.serving, []);
  used.controller.abort(); await assert.rejects(busy);
  const apart = await shared(t, { blocked: true }), asking = apart.use({ action: 'connect', device: 'Laptop' }); await apart.answer((await apart.called()).id, 'open');
  const result = await asking; assert.equal(result.connected, false); assert.match(result.note, /autogroup:self/); assert.deepEqual((await apart.laptop.devices()).asks, []);
});

test('calls are limited, expire, and belong only to the two devices they are between', () => {
  let now = 1000; const known = new Map(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => [id, { id, name: id }])), calls = new Calls({ known: id => known.get(id), now: () => now }), a = known.get('a');
  const { id } = calls.place(a, { to: 'b', wants: ['manage', 'read'] }); assert.equal(calls.place(a, { to: 'b' }).id, id, 'asking twice shows one card'); assert.deepEqual(calls.forDevice('b')[0].wants, ['read']);
  for (const to of ['a', 'zz', null]) assert.throws(() => calls.place(a, { to }), /no longer connected/);
  assert.throws(() => calls.answer(known.get('c'), { id, origin: 'https://c.example.test' }), /expired/); assert.deepEqual(calls.read(known.get('c'), { id, withdraw: true }), { state: 'expired' });
  for (const bad of ['http://b.example.test', 'https://b.example.test/path', 'https://u:p@b.example.test', '']) assert.throws(() => calls.answer(known.get('b'), { id, origin: bad }), /private HTTPS/);
  for (const to of ['c', 'd', 'e', 'f']) calls.place(a, { to }); assert.throws(() => calls.place(a, { to: 'g' }), /Too many/);
  known.delete('b'); assert.deepEqual(calls.read(a, { id }), { state: 'expired' }, 'a removed device takes its calls along'); now += callMs; assert.deepEqual(calls.waiting(), []);
});

test('a request can never ask to manage, and who may use the tool is limited', async t => {
  const requests = new PairRequests(), ask = wants => requests.ask({ name: 'X', kind: 'computer', tokenDigest: String(requests.requests.size).padStart(64, 'a'), wants }).wants;
  assert.deepEqual(ask(['manage', 'read', home]), ['read']); assert.equal(ask('manage'), undefined); assert.equal(ask(undefined), undefined);
  assert.equal(await onPublicInternet(origin, network({ served: { Foreground: { x: { AllowFunnel: { [`${host}:443`]: true } } } } })), true); assert.equal(await onPublicInternet(origin, network()), false);
  assert.deepEqual(silentComputers({ Peer: { a: { Online: true, OS: 'macOS', DNSName: 'mac.example.test.' }, b: { Online: true, OS: 'iOS', DNSName: 'phone.example.test.' }, c: { Online: false, OS: 'linux', DNSName: 'old.example.test.' } } }, []), ['mac']);
});
