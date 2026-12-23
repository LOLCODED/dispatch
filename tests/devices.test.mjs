import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SyncHost } from '../src/sync/host.mjs';
import { ProfileIdentity } from '../src/sync/identity.mjs';
import { RecordStore } from '../src/sync/records.mjs';
import { computer, origin, sendTo, serverProcess } from './device-double.mjs';

const slow = { timeout: 90_000 };
const over = async (device, id, state = 'finished') => device.until(async () => {
  const row = device.engine.store.db.prepare('SELECT state FROM sent_chats WHERE id=?').get(id);
  return row?.state === state;
}, `chat becomes ${state}`);
const phase = (device, id, wanted) => device.until(async () => (await device.chat(id))?.progress?.phase === wanted, `chat is ${wanted}`);

test('a profile kept on this computer sends one chat to the server and nothing else', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.ask('A private question');
  assert.equal((await laptop.join(['run'])).status, 200);
  const { id } = await laptop.send('Why is the player late?');
  await over(laptop, id);
  assert.deepEqual((await laptop.shared()).threads.map(thread => [thread.id, thread.latest.deviceName]), [[id, 'Shed']]);
  assert.equal((await laptop.shared()).state, 'local');
  assert.deepEqual((await server.runs()).map(run => [run.id, run.input]), [[id, 'Why is the player late?']]);
  const second = await laptop.send('And why twice?', { chat: id });
  await over(laptop, second.id);
  const runs = await server.runs();
  assert.equal(runs.length, 2);
  assert.ok(runs.every(run => run.sessionId === 'server-session'));
  const here = await laptop.call(`/api/shared/chats/${id}/messages`, { input: 'Now here' });
  assert.equal(here.status, 201);
  await laptop.until(() => /Why is the player late[^]*And why twice/.test(laptop.adapter.calls.at(-1).prompt), 'the chat carries on here with what was said there');
});

test('a lost reply and a restart never start a chat twice', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  let lost = 0;
  laptop.network.loseReply = path => path.endsWith('/run') && lost++ < 3;
  const { id } = await laptop.send('hold this one');
  await phase(laptop, id, 'running');
  assert.ok(lost > 3);
  assert.equal((await server.runs()).length, 1);
  await server.kill();
  await laptop.until(async () => (await laptop.devices()).servers[0].online === false, 'the server shows as offline');
  assert.equal((await laptop.call(`/api/devices/chats/${id}`, { action: 'move' })).status, 409);
  await server.start();
  await over(laptop, id);
  const runs = await server.runs();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status === 'completed', false);
});

test('a chat for an unreachable server waits, can move here or be cancelled, and keeps running while this computer is off', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  await laptop.until(async () => (await laptop.devices()).servers[0].online, 'online');
  laptop.network.offline = true;
  const waiting = await laptop.send('Later'), dropped = await laptop.send('Never');
  await laptop.until(async () => (await laptop.devices()).servers[0].online === false, 'offline');
  assert.equal((await laptop.chat(waiting.id)).state, 'waiting');
  assert.deepEqual((await laptop.call(`/api/devices/chats/${dropped.id}`, { action: 'cancel' })).body, { cancelled: true });
  const moved = (await laptop.call(`/api/devices/chats/${waiting.id}`, { action: 'move' })).body;
  assert.ok(laptop.engine.get(moved.run));
  laptop.network.offline = false;
  await laptop.until(async () => (await laptop.devices()).servers[0].online, 'online again');
  assert.equal((await server.runs()).length, 0);
  const { id } = await laptop.send('hold while I am away');
  await phase(laptop, id, 'running');
  laptop.network.offline = true;
  server.release();
  await laptop.until(async () => (await server.runs())[0].status !== 'implementing', 'it finishes there');
  laptop.network.offline = false;
  await over(laptop, id);
});

test('the server refuses until its owner allows chats, caps their access, and stops them when that is withdrawn', slow, async t => {
  const server = await serverProcess(t, { runs: 'off' }), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  const refused = await laptop.send('Not allowed');
  await over(laptop, refused.id, 'failed');
  assert.match((await laptop.chat(refused.id)).progress.blocked.message, /does not run chats for other computers/);
  assert.equal((await server.runs()).length, 0);
  await server.set('devices.runs', 'worktrees');
  const { id } = await laptop.send('hold with full access', { access: 'full', kind: 'change', projectId: laptop.project.id });
  await phase(laptop, id, 'running');
  assert.equal((await server.runs())[0].access, 'worktrees');
  await server.set('devices.runs', 'off');
  await over(laptop, id);
  assert.equal((await server.runs())[0].status, 'cancelled');
});

test('a removed computer can start nothing more and its running chats stop', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  const { id } = await laptop.send('hold on');
  await phase(laptop, id, 'running');
  const [device] = await server.control({ action: 'devices' });
  assert.deepEqual([device.name, device.access], ['Laptop', ['run']]);
  await server.control({ action: 'revoke', id: device.id });
  await laptop.until(async () => (await laptop.devices()).servers[0].revoked, 'the laptop is told');
  assert.equal((await server.runs())[0].status, 'cancelled');
  await laptop.send('One more');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await server.runs()).length, 1);
});

test('two computers on one stored profile see and stop each other’s server chats; another profile sees nothing', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet'), other = await computer(t, server, 'Other');
  for (const device of [laptop, tablet]) assert.equal((await device.join(['profile', 'run'])).status, 200);
  await other.join(['run']);
  const { id } = await laptop.send('hold together');
  await tablet.until(async () => (await tablet.chat(id))?.from === 'Laptop', 'the tablet sees it');
  assert.equal(await other.chat(id), undefined);
  assert.equal((await tablet.call(`/api/devices/chats/${id}`, { action: 'stop' })).status, 200);
  await over(laptop, id);
  const own = await other.send('Mine alone');
  await over(other, own.id);
  assert.ok(!(await tablet.shared()).threads.some(thread => thread.id === own.id));
});

test('a missing repository is offered for cloning, never cloned on its own', slow, async t => {
  const server = await serverProcess(t, { repository: false }), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  const { id } = await laptop.send('Look at the player', { projectId: laptop.project.id });
  await phase(laptop, id, 'blocked');
  const { blocked } = (await laptop.chat(id)).progress;
  assert.deepEqual([blocked.reason, blocked.name, blocked.clone], ['repository', 'player', true]);
  assert.equal((await server.runs()).length, 0);
  assert.equal((await laptop.call(`/api/devices/chats/${id}`, { action: 'stop' })).status, 200);
  await over(laptop, id, 'failed');
});

test('a token opens only what it was given', slow, async t => {
  const server = await serverProcess(t), send = sendTo(server);
  const { code } = await server.control({ action: 'pair', access: ['run'] });
  const post = async (path, data, token) => { const response = await send(`${origin}/api/sync/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(data) }); return { status: response.status, body: await response.json() }; };
  const { body: { token } } = await post('pair', { code, name: 'Runner' });
  for (const [path, data] of [['push', { records: [] }], ['erase', {}], ['slot', { key: 'a' }], ['offer', {}], ['devices', { action: 'pair' }], ['devices', { action: 'approve', id: 'x', access: ['manage'] }]]) assert.equal((await post(path, data, token)).status, 403, path);
  assert.equal((await post('more', { wants: ['manage'] }, token)).status, 200);
  const hello = (await post('hello', {}, token)).body;
  assert.deepEqual(hello.me.access, ['run']);
  assert.ok(!('asks' in hello) && !('stored' in hello));
  assert.equal((await post('hello', {})).status, 401);
});

const ownerActions = (device, data) => device.call('/api/devices/manage', { origin, ...data });
const joining = async device => (await device.devices()).joining;

test('a computer joins when an owner approves the same number, and never gets more than was approved', slow, async t => {
  const server = await serverProcess(t), owner = await computer(t, server, 'Owner'), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet');
  await owner.join(['profile', 'manage']);
  const ask = (device, wants) => device.call('/api/devices/join', { origin, name: device.name, wants });
  assert.equal((await ask(laptop, ['run', 'manage'])).body.joining.state, 'waiting');
  assert.equal((await ask(tablet, ['run'])).body.joining.state, 'waiting');
  const { asks } = await owner.until(async () => { const [known] = (await owner.devices()).servers; return known.asks.length === 2 && known; }, 'the owner sees both');
  const [first, second] = [asks.find(item => item.name === 'Laptop'), asks.find(item => item.name === 'Tablet')];
  assert.notEqual(first.number, second.number);
  assert.equal((await joining(laptop)).number, first.number);
  assert.equal((await ownerActions(laptop, { action: 'approve', id: first.id, access: ['manage'] })).status, 404);
  assert.equal((await ownerActions(owner, { action: 'approve', id: first.id, access: ['run'] })).status, 200);
  assert.equal((await ownerActions(owner, { action: 'approve', id: first.id, access: ['manage'] })).status, 409);
  await laptop.until(async () => (await laptop.devices()).servers[0]?.online, 'the laptop joins');
  assert.deepEqual((await laptop.devices()).servers[0].access, ['run']);
  assert.equal((await joining(laptop)).state, 'partly');
  assert.equal((await ownerActions(laptop, { action: 'devices' })).status, 403);
  assert.equal((await ownerActions(owner, { action: 'decline', id: second.id })).status, 200);
  await tablet.until(async () => (await joining(tablet)).state === 'declined', 'the tablet is told');
  assert.deepEqual((await tablet.devices()).servers, []);
});

test('storing a second profile on a server is noticed before anything is mixed', slow, async t => {
  const server = await serverProcess(t), work = await computer(t, server, 'Work'), home = await computer(t, server, 'Home');
  await work.ask('Work question');
  const mine = await home.ask('Home question');
  await work.join(['profile']);
  await work.until(async () => (await work.shared()).syncedAt && (await work.shared()).waiting === 0, 'stored');
  const { body } = await home.join(['profile']);
  assert.deepEqual([body.joining.state, body.joining.chats], ['combine', 1]);
  assert.equal((await home.shared()).state, 'local');
  await home.call('/api/devices/joining', { action: 'cancel' });
  assert.ok(!(await work.shared()).threads.some(thread => thread.id === mine.id));
  await home.join(['profile']);
  await home.call('/api/devices/joining', { action: 'combine' });
  await work.until(async () => (await work.shared()).threads.some(thread => thread.id === mine.id), 'combined on request');
});

const page = { title: 'Late invoices', html: '<p>Late</p>', reads: [] };
const stored = async (t, access = ['profile', 'run'], options) => {
  const server = await serverProcess(t, options), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet');
  for (const device of [laptop, tablet]) { await device.join(access); await device.until(async () => (await device.shared()).syncedAt, 'level'); }
  return { server, laptop, tablet };
};

test('widgets and the Home layout follow a stored profile, but what a widget reads is approved on each computer', slow, async t => {
  const { laptop, tablet } = await stored(t);
  const run = await laptop.ask('Make a widget'), { widgets } = laptop.live;
  widgets.save(run, page);
  const [made] = widgets.items;
  made.reads = [{ source: 'read_ticket', label: 'Tickets', args: {}, projectId: laptop.project.id }];
  await widgets.add(made.id);
  await tablet.until(() => tablet.live.widgets.items.some(item => item.id === made.id), 'the widget arrives');
  const theirs = tablet.live.widgets.items.find(item => item.id === made.id);
  assert.equal(theirs.approved, null);
  assert.equal(theirs.reads[0].projectId, tablet.project.id);
  await laptop.live.settingsRegistry.set('desktop.home', [{ id: 'active', w: 3, h: 1 }]);
  await tablet.until(() => JSON.stringify(tablet.live.widgets.home) === '[{"id":"active","w":3,"h":1}]', 'the layout arrives');
  await tablet.live.widgets.delete(made.id);
  await laptop.until(() => !laptop.live.widgets.items.some(item => item.id === made.id), 'the removal arrives');
});

test('a workflow runs in one place, moves to the server on request, and each time is handed out once', slow, async t => {
  const { server, laptop, tablet } = await stored(t), { state } = laptop.engine.store;
  const policy = { workspaceId: 'all', source: 'check', id: 'aaaaaaaa-1111', prompt: 'Look for dead links', success: 'None are left', mode: 'observe', trigger: 'schedule', daily: true, times: ['09:00'], paused: true };
  await laptop.live.settingsRegistry.set('director.workflows', [policy]);
  const [listed] = await tablet.until(async () => { const { workflows } = await tablet.shared(); return workflows.length && workflows; }, 'the tablet lists it');
  assert.deepEqual([listed.here, listed.place, tablet.engine.store.state.workflows?.length ?? 0], [false, 'Laptop', 0]);
  assert.equal((await tablet.call(`/api/shared/workflows/${listed.id}`, { runsOn: 'server' })).status, 200);
  await laptop.until(() => state.workflows.length === 0, 'it leaves the laptop');
  await tablet.until(async () => (await tablet.shared()).workflows[0]?.place === 'Shed', 'it shows on the server');
  await tablet.call(`/api/shared/workflows/${listed.id}`, { runsOn: 'server', remove: true });
  await laptop.until(async () => (await laptop.shared()).workflows.length === 0, 'a removal reaches everyone');
  assert.ok(server.port);
});

test('a workflow never reaches the server without permission to run there', slow, async t => {
  const { laptop } = await stored(t, ['profile']);
  await laptop.live.settingsRegistry.set('director.workflows', [{ workspaceId: 'all', source: 'briefing', mode: 'observe', trigger: 'manual' }]);
  const [listed] = await laptop.until(async () => { const { workflows } = await laptop.shared(); return workflows.length && workflows; }, 'listed');
  const refused = await laptop.call(`/api/shared/workflows/${listed.id}`, { runsOn: 'server' });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /Add the server as a device/);
});

test('each scheduled time is handed to one computer, however often it is asked for', () => {
  const db = new DatabaseSync(':memory:'), server = new SyncHost({ db, records: new RecordStore(db), identity: new ProfileIdentity(db) });
  const claim = id => server.slot({ id }, { key: 'workflow:2026-01-01T09:00' }).yours;
  assert.deepEqual([claim('laptop'), claim('tablet'), claim('server'), claim('laptop')], [true, false, false, true]);
  assert.throws(() => server.push({ id: 'laptop', name: 'Laptop', access: ['profile'] }, { records: [{ kind: 'file' }] }), /Unsupported/);
  const workflow = { kind: 'workflow', id: 'a1', at: Date.now(), body: { runsOn: 'server', policy: {} } };
  assert.equal(server.push({ id: 'laptop', name: 'Laptop', access: ['profile'] }, { records: [workflow] }).kept, 0);
  assert.equal(server.push({ id: 'laptop', name: 'Laptop', access: ['profile', 'run'] }, { records: [workflow] }).kept, 1);
});

test('a model the server does not have is refused, never replaced by another account’s', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  const { id } = await laptop.send('Say hello', { execution: { provider: 'claude', model: 'not-there' } });
  await laptop.until(async () => (await laptop.chat(id))?.state === 'failed', 'it is refused');
  assert.match((await laptop.chat(id)).progress.blocked.message, /not-there is not available on Shed/);
  assert.equal((await server.runs()).length, 0);
});
