import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { addProfile, readCatalog, saveCatalog } from '../src/devices/catalog.mjs';
import { Store } from '../src/store.mjs';
import { RecordStore } from '../src/sync/records.mjs';
import { addressOf, computers, home } from './device-double.mjs';

// Two computers and a server that all know each other, as at home: any of them can keep a profile, sleep or be removed.
const slow = { timeout: 60_000 }, desktop = { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64') };
const send = async (from, to, input, more) => (await from.call('/api/devices/chats', { origin: addressOf(to), input, kind: 'answer', ...more })).body;
const answered = (device, id) => device.until(async () => (await device.shared()).threads?.find(item => item.turnIds.includes(id)), `the answer to ${id}`);
const running = (device, id) => device.until(async () => (await device.chat(id))?.progress?.run, 'it runs');
const onlyDevice = async device => (await device.call('/api/devices/manage', { action: 'devices' })).body[0];

test('a computer that keeps a profile is offered in it, and its own page knows whose it is', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await PC.join([home, 'run', 'manage']); await Mac.join([home, 'run', 'manage']); await connect('PC', 'Mac'); await open('PC', 'Mac');
  assert.deepEqual((await PC.devices()).servers.map(({ name, access, runs }) => [name, access.includes('run'), runs]), [['Shed', true, 'home'], ['Mac', true, 'full']]);
  const response = await fetch(`http://127.0.0.1:${PC.http.address().port}/there/mac.example.test/api/workspace`, { headers: desktop }), { devices } = await response.json();
  assert.deepEqual([devices.server.name, devices.servers.map(({ name }) => name)], ['Mac', ['Shed']]);
});

test('a chat on a computer that falls asleep waits, goes on when it wakes, and never runs twice', slow, async t => {
  const { PC, Mac, connect, asleep } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac');
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  asleep.add('Mac'); await PC.until(async () => !(await PC.devices()).servers[0].online, 'it is seen as off');
  assert.deepEqual([(await PC.chat(id)).state, (await PC.chat(id)).online], ['sent', false]);
  const later = await send(PC, 'Mac', 'after the nap'); Mac.network.release = true; asleep.delete('Mac');
  await PC.until(async () => !(await PC.devices()).chats.length, 'both are over');
  assert.deepEqual(Mac.engine.runs.map(run => [run.id, run.status]).sort(), [[id, 'ready'], [later.id, 'ready']].sort());
});

test('a chat ends here when the other device stops allowing it, and nothing keeps the two connected', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac');
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  await Mac.call('/api/devices/manage', { action: 'access', id: (await onlyDevice(Mac)).id, access: ['read'] });
  const failed = await PC.until(async () => { const chat = await PC.chat(id); return chat?.state === 'failed' && chat; }, 'it ends');
  assert.match(failed.progress.blocked.message, /Mac no longer runs chats for this computer/); assert.equal(Mac.engine.runs[0].status, 'cancelled');
  assert.equal((await PC.call('/api/devices/forget', { origin: addressOf('Mac') })).status, 200);
});

test('being removed ends what ran there, keeps the chats here, and connecting again goes on', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); await open('PC', 'Mac'); const { id: note } = await Mac.ask('a note'); await answered(PC, note);
  const { id } = await send(PC, 'Mac', 'hold and think'), { id: stopping } = await send(PC, 'Mac', 'hold and think too'); await running(PC, id); await running(PC, stopping);
  await Mac.call('/api/devices/manage', { action: 'revoke', id: (await onlyDevice(Mac)).id });
  assert.match((await PC.until(async () => { const chat = await PC.chat(id); return chat?.state === 'failed' && chat; }, 'it ends')).progress.blocked.message, /Mac removed this computer/);
  assert.equal((await PC.shared()).threads.length, 1);
  await connect('PC', 'Mac'); await PC.until(async () => (await PC.shared()).state === 'connected', 'level again');
  assert.deepEqual([(await PC.devices()).servers.length, (await PC.shared()).threads.some(item => item.id === note)], [1, true]);
});

test('a proxy that asks for its own sign-in is not taken for being removed', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  const { servers } = PC.http.devices, real = servers.send;
  servers.send = async () => ({ ok: false, status: 401, json: async () => { throw new Error('a page'); } });
  await PC.until(async () => (await PC.devices()).servers[0].problem, 'a problem shows'); assert.equal((await PC.devices()).servers[0].revoked, false); assert.equal((await PC.chat(id)).state, 'sent');
  servers.send = real; Mac.network.release = true; await PC.until(async () => !(await PC.devices()).chats.length, 'it ends well');
});

test('two devices of one name are told apart by their addresses, also for an agent', slow, async t => {
  const { PC, Mini, connect } = await computers(t, ['PC', 'Mac', 'Mini']);
  Mini.http.devices.device.update({ name: 'mac' }); await connect('PC', 'Mac'); await connect('PC', 'Mini');
  assert.deepEqual((await PC.devices()).servers.map(({ name }) => name), ['Mac (mac)', 'mac (mini)']);
  const run = await PC.ask('hand this over'), offer = device => PC.live.handoffs.call(run, { action: 'offer', title: 'Task', prompt: 'Do it', where: 'device', device, reason: 'It has the files' });
  await assert.rejects(offer('Mac'), /No connected device has that name/); await offer('mac (mini)');
  assert.equal(PC.live.handoffs.items.at(-1).origin, addressOf('Mini'));
});

test('a chat the keeper of a profile sent on to a third device is seen while it works, and only watched', slow, async t => {
  const { server, PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); await Mac.join([home, 'run', 'manage']); await open('PC', 'Mac');
  const { id } = await Mac.send('hold for the mac'), seen = await PC.until(() => PC.chat(id), 'the PC sees it');
  assert.deepEqual([seen.device, seen.from, seen.watch, seen.mine], ['Shed', 'Mac', true, false]);
  assert.equal((await PC.call(`/api/devices/chats/${id}`, { action: 'stop' })).status, 409);
  server.release(); assert.equal((await answered(PC, id)).latest.deviceName, 'Shed'); await PC.until(async () => !await PC.chat(id), 'and is no longer listed as working');
});

test('a chat sent to the keeper and answered there afterwards is seen working by the computer that sent it', slow, async t => {
  const { PC, MacBook, connect, open } = await computers(t, ['PC', 'MacBook']);
  await connect('PC', 'MacBook'); await open('PC', 'MacBook');
  const { id } = await send(PC, 'MacBook', 'Look at the player');
  await answered(PC, id);
  await PC.until(async () => (await PC.chat(id))?.state !== 'sent', 'the sent turn is over');
  const next = await MacBook.live.followup(id, { input: 'hold and think again' });
  const seen = await PC.until(async () => (await PC.devices()).chats.find(item => item.id === next.id), 'the reply typed on the MacBook is seen working');
  assert.deepEqual([seen.chat, seen.mine, seen.progress.phase], [id, false, 'running']);
  assert.equal((await PC.call(`/api/devices/chats/${next.id}`, { action: 'stop' })).status, 200);
  await PC.until(async () => (await PC.shared()).threads.some(item => item.id === id && item.turnIds.includes(next.id)) && !(await PC.devices()).chats.some(item => item.id === next.id), 'then it is over here too');
});

test('and one another computer of the profile sent on is seen by its keeper', slow, async t => {
  const { server, PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); await PC.join([home, 'run', 'manage']); await open('PC', 'Mac');
  const { id } = await PC.send('hold for the pc'), seen = await Mac.until(() => Mac.chat(id), 'the Mac sees it');
  assert.deepEqual([seen.device, seen.from, seen.watch], ['Shed', 'PC', true]); server.release(); await answered(Mac, id);
});

test('a computer whose only profile is kept elsewhere still runs what another one sends', slow, async t => {
  const { PC, Mac, Mini, connect, open } = await computers(t, ['PC', 'Mac', 'Mini']);
  await connect('PC', 'Mac'); await connect('Mini', 'Mac'); await connect('PC', 'Mini'); await open('PC', 'Mac'); await open('Mini', 'Mac');
  const { id } = await send(PC, 'Mini', 'a job for the mini'); await answered(PC, id); assert.equal(Mini.engine.runs[0].id === id || Mini.engine.runs[0].remote.id === id, true);
  for (const device of [Mac, Mini]) await answered(device, id);
  assert.equal((await PC.shared()).threads.length, 1); assert.equal((await Mini.shared()).threads.length, 1);
});

test('twenty chats sent at once all arrive once', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); await open('PC', 'Mac');
  await Promise.all(Array.from({ length: 20 }, (_, index) => send(PC, 'Mac', `task ${index}`)));
  await PC.until(async () => (await PC.shared()).threads.length === 20 && !(await PC.devices()).chats.length, 'all are answered'); assert.equal(Mac.engine.runs.length, 20);
});

// A profile that nobody opened since the computer started: only its files are there.
function closedProfile(device, name, runs) {
  const { dataDir } = device.engine, { profile, catalog } = addProfile(readCatalog(dataDir), { name }), folder = join(dataDir, 'Profiles', profile.id);
  saveCatalog(dataDir, catalog);
  const store = new Store(folder, true); store.state.runs = runs; store.save();
  const records = new RecordStore(store.db), body = { chat: 'kept-1', title: 'Holiday budget', request: 'Plan the holiday budget', answer: 'Planned.', createdAt: '2026-01-01', finishedAt: '2026-01-01', repositories: [] };
  records.put({ kind: 'turn', id: 'kept-1', device: 'tablet', deviceName: 'Tablet', at: 5, body }); store.db.close();
  return { ...profile, folder };
}
const taxes = '10000000-0000-4000-8000-00000000000a';
const old = more => ({ id: taxes, mode: 'live', title: 'Tax return', input: 'Sort the receipts, the key is ghp_0123456789abcdefghijklmnopqrstuvwxyzAB', summary: 'Sorted.', status: 'ready', createdAt: '2026-01-02', ...more });

test('asking about a computer looks in every profile kept on it, without starting a closed one', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac', ['read']); await Mac.ask('a recipe for soup');
  const work = closedProfile(Mac, 'Work', [old(), old({ id: 'b-1', title: 'Tax website', status: 'implementing' })]), run = { id: 'asking' }, { chatReader } = PC.live;
  const { found, notLookedAt } = await chatReader.find(run, 'tax'), chat = found.find(({ title }) => title === 'Tax return');
  assert.deepEqual([chat.device, chat.profile, chat.ref], ['Mac', 'Work', 'chat:mac.example.test:' + taxes]); assert.ok(!notLookedAt?.some(line => line.startsWith('Mac')));
  assert.equal(found.find(({ title }) => title === 'Tax website').state, 'Interrupted', 'nothing works in a closed profile');
  assert.equal((await chatReader.find(run, 'soup')).found.find(({ device }) => device === 'Mac').profile, readCatalog(Mac.engine.dataDir).profiles[0].name);
  const read = await chatReader.read(run, { ref: chat.ref }); assert.equal(read.profile, 'Work'); assert.match(read.messages[0].text, /receipts/); assert.doesNotMatch(JSON.stringify(read), /ghp_0123/);
  const kept = (await chatReader.find(run, 'holiday')).found[0]; assert.equal(kept.profile, 'Work'); assert.equal((await chatReader.read(run, { ref: kept.ref })).messages.at(-1).text, 'Planned.');
  await assert.rejects(chatReader.read(run, { ref: 'chat:mac.example.test:nope' }), /not on that device/);
  assert.equal(existsSync(join(work.folder, 'desktop.json')), false);
});

test('a chat of another profile opens in that profile', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac'); const work = closedProfile(Mac, 'Work', [old()]), { id: soup } = await Mac.ask('a recipe for soup');
  const screen = async show => (await PC.call('/api/devices/screen', { origin: addressOf('Mac'), show })).body.url;
  assert.match(await screen(`chat-${taxes}`), new RegExp(`profile=${work.id}`)); assert.match(await screen(`chat-${soup}`), new RegExp(`profile=${home}`));
});

test('a device without Read chats sees no profile, and a chat both know is listed once', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']);
  await connect('PC', 'Mac', [home, 'run']); closedProfile(Mac, 'Work', [old()]);
  const closed = await PC.live.chatReader.find({ id: 'asking' }, 'tax'); assert.deepEqual(closed.found, []); assert.match(closed.notLookedAt.find(line => line.startsWith('Mac')), /may not look/);
  await Mac.call('/api/devices/manage', { action: 'access', id: (await onlyDevice(Mac)).id, access: [home, 'read', 'run'] });
  await open('PC', 'Mac'); const { id } = await PC.ask('a poem about frost'); await Mac.until(async () => (await Mac.shared()).threads?.some(item => item.turnIds.includes(id)), 'the Mac has it');
  await PC.until(async () => (await PC.devices()).servers[0].access.includes('read'), 'the new access');
  assert.equal((await PC.live.chatReader.find({ id: 'asking' }, 'frost')).found.length, 1);
});
