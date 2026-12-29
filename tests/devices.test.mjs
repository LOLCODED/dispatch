import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { ProfileKeeper } from '../src/sync/keeper.mjs';
import { ProfileIdentity } from '../src/sync/identity.mjs';
import { RecordStore } from '../src/sync/records.mjs';
import { git } from '../src/local-tools.mjs';
import { computer, home, origin, sendTo, serverProcess } from './device-double.mjs';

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
  assert.match((await laptop.chat(refused.id)).progress.blocked.message, /does not run chats for others/);
  assert.equal((await server.runs()).length, 0);
  await server.set('devices.runs', 'worktrees');
  const { id } = await laptop.send('hold with full access', { access: 'full', afk: true, kind: 'change', projectId: laptop.project.id });
  await phase(laptop, id, 'running');
  assert.equal((await server.runs())[0].access, 'worktrees');
  assert.equal((await server.runs())[0].afk, true);
  const { defaults } = (await laptop.devices()).servers[0];
  assert.deepEqual([typeof defaults.access, defaults.afk], ['string', false]);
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

test('a chat about a repository that only the server has starts there', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'); await laptop.join([home, 'run']); await laptop.keep();
  laptop.live.projects.splice(0); laptop.engine.store.save();
  const [player] = await laptop.until(async () => { const { repositories } = await laptop.shared(); return repositories?.length && repositories; }, 'the laptop knows where it is');
  assert.deepEqual([player.name, player.origins], ['player', [origin]]);
  const { status, body } = await laptop.call('/api/devices/chats', { origin: origin, input: 'Explain the player', kind: 'answer', projectId: player.id }); assert.equal(status, 201, JSON.stringify(body));
  await over(laptop, body.id);
  const thread = await laptop.until(async () => (await laptop.shared()).threads.find(item => item.id === body.chat), 'the answer arrives'); assert.deepEqual(thread.repositories, ['player']);
  assert.equal((await laptop.call('/api/devices/chats', { origin: origin, input: 'Gone', projectId: 'elsewhere:none' })).status, 409);
});

test('two computers on one stored profile see and stop each other’s server chats; another profile sees nothing', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet'), other = await computer(t, server, 'Other');
  for (const device of [laptop, tablet]) { assert.equal((await device.join([home, 'run'])).status, 200); await device.keep(); await device.until(async () => (await device.shared()).synced, 'level'); }
  await other.join(['run']);
  const read = async () => JSON.stringify((await tablet.call('/api/workspace')).body);
  await tablet.until(async () => { const before = await read(); await new Promise(resolve => setTimeout(resolve, 200)); return before === await read(); }, 'nothing changes while nothing happens, so the page is not redrawn');
  const { id } = await laptop.send('hold together');
  await tablet.until(async () => (await tablet.chat(id))?.from === 'Laptop', 'the tablet sees it');
  assert.equal(await other.chat(id), undefined);
  assert.equal((await tablet.call(`/api/devices/chats/${id}`, { action: 'stop' })).status, 200);
  await over(laptop, id);
  const own = await other.send('Mine alone');
  await over(other, own.id);
  assert.ok(!(await tablet.shared()).threads.some(thread => thread.id === own.id));
});

test('a chat started on the server is live on the computers that opened its profile, with what it shows, and they can steer it', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), other = await computer(t, server, 'Other');
  await laptop.join([home, 'run']); await laptop.keep(); await laptop.until(async () => (await laptop.shared()).synced, 'level'); await other.join(['run']);
  const { id } = await server.tell({ ask: 'hold the first look', project: true }), html = `<p>Two looks</p><!--${'x'.repeat(1_900_000)}-->`, { id: page } = await server.tell({ show: id, html });
  const seen = await laptop.until(async () => { const chat = await laptop.chat(id); return chat?.progress.run.shown?.length && chat; }, 'the laptop sees it with its page');
  assert.deepEqual([seen.from, seen.repository, seen.watch, seen.progress.phase, seen.progress.run.shown[0].caption], ['Shed', 'player', false, 'running', 'Pick one']);
  assert.equal(await other.chat(id), undefined);
  const { port } = laptop.http.address(), headers = { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64') }, address = `http://127.0.0.1:${port}/api/runs/${id}/artifacts/${page}`;
  const shown = await fetch(`${address}?page`, { headers }); assert.match(await shown.text(), /Two looks/); assert.match(shown.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await fetch(address, { headers, method: 'GET' })).headers.get('content-disposition').startsWith('attachment'), true);
  assert.equal((await fetch(address.replace(page, id), { headers })).status, 409);
  const steered = await laptop.call(`/api/devices/chats/${id}`, { action: 'message', input: 'hold the second look' }); assert.equal(steered.status, 200);
  const next = await laptop.until(async () => (await laptop.devices()).chats.find(item => item.chat === id), 'its next turn follows in the same chat'); assert.notEqual(next.id, id);
  assert.equal((await laptop.call(`/api/devices/chats/${next.id}`, { action: 'stop' })).status, 200);
  const thread = await laptop.until(async () => (await laptop.shared()).threads.find(item => item.id === id && item.turnIds.length === 2), 'both turns arrive');
  assert.deepEqual([thread.latest.status, thread.repositories], ['cancelled', ['player']]);
  await laptop.until(async () => !(await laptop.devices()).chats.length, 'and is no longer listed as working');
  const { body } = await laptop.call(`/api/shared/chats/${id}`); assert.equal(body.turns[0].shown[0].id, page);
  assert.match(await (await fetch(`${address}?page`, { headers })).text(), /Two looks/);
});

test('the page of a chat on a server is passed on only to a device that may manage it, and never runs as this app', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), guest = await computer(t, server, 'Guest');
  await laptop.join([home, 'run', 'manage']); await guest.join([home, 'run']);
  const { id } = await server.tell({ ask: 'hold on', project: true }), { id: page } = await server.tell({ show: id, html: '<p>Look</p>' });
  const host = new URL(origin).host, headers = { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64') };
  const visit = (device, path, more) => fetch(`http://127.0.0.1:${device.http.address().port}/there/${host}${path}`, { headers, ...more });
  const run = await visit(laptop, `/api/runs/${id}/export`); assert.equal(run.status, 200); assert.equal((await run.json()).run.id, id);
  const html = await visit(laptop, `/api/runs/${id}/artifacts/${page}?inline`); assert.match(html.headers.get('content-security-policy'), /sandbox allow-scripts(?! allow-same-origin)/); assert.equal(html.headers.get('set-cookie'), null);
  assert.equal((await visit(guest, `/api/runs/${id}/export`)).status, 403);
  for (const path of ['/api/devices/manage', '/api/sync/hello', '/api/keeper/describe', '/api/host/devices', '/api/desktop/quit']) assert.equal((await visit(laptop, path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' })).status, 404, path);
  assert.equal((await fetch(`http://127.0.0.1:${laptop.http.address().port}/there/elsewhere.example/api/workspace`, { headers })).status, 404);
  const events = await visit(laptop, `/api/runs/${id}/events`), reader = events.body.getReader(); assert.match(Buffer.from((await reader.read()).value).toString(), /^data: /);
  const [device] = (await server.control({ action: 'devices' })).filter(item => item.name === 'Laptop'); await server.control({ action: 'revoke', id: device.id });
  for (let part = await reader.read().catch(() => ({ done: true })); !part.done; part = await reader.read().catch(() => ({ done: true }))) ;
  assert.equal((await visit(laptop, `/api/runs/${id}/export`)).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${laptop.http.address().port}/there/${host}/api/workspace`)).status, 401);
});

test('the terminals open on a server are listed only for a device that may manage it', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), guest = await computer(t, server, 'Guest');
  await laptop.join([home, 'run', 'manage']); await guest.join([home, 'run']);
  const { id } = await server.tell({ terminal: 'echo hello', name: 'Fix the build' }), listed = async device => (await device.devices()).servers[0]?.terminals;
  const [terminal] = await laptop.until(async () => (await listed(laptop))?.length && listed(laptop), 'the terminal is listed');
  assert.deepEqual([terminal.id, terminal.name, terminal.profile, terminal.status], [id, 'Fix the build', 'shell', 'running']);
  await guest.until(async () => (await guest.devices()).servers[0]?.online, 'the guest is connected'); assert.equal(await listed(guest), undefined);
});

test('an agent here finds and reads a chat that is working on another device', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), guest = await computer(t, server, 'Guest');
  await laptop.join([home, 'run', 'manage']); await guest.join([home, 'run']);
  const { id } = await server.tell({ ask: 'hold on while the series is copied', project: true }), asking = { id: 'asking' };
  const found = await laptop.until(async () => (await laptop.live.chatReader.find(asking, 'series copied')).found.find(item => item.ref.endsWith(id)), 'the chat is found there');
  assert.match(found.ref, /^chat:server\.example\.test:/); assert.ok(found.state);
  const read = await laptop.live.chatReader.read(asking, { ref: found.ref }); assert.match(read.messages[0].text, /series is copied/); assert.equal(asking.reads[0].origin, origin);
  assert.match((await guest.live.chatReader.find({ id: 'guest' }, 'series copied')).notLookedAt[0], /may not look/);
});

test('a chat working on a computer is seen on the server that keeps the profile, and only steered where it runs', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet');
  for (const device of [laptop, tablet]) { await device.join([home, 'run']); await device.keep(); await device.until(async () => (await device.shared()).synced, 'level'); }
  const run = await laptop.live.create({ input: 'hold and think here', kind: 'answer' }, { director: true });
  const chat = await laptop.until(async () => (await server.tell({ chats: true })).chats.find(item => item.id === run.id), 'the server sees it');
  assert.deepEqual([chat.device, chat.watch, chat.mine], ['Laptop', true, false]);
  await tablet.until(async () => (await tablet.chat(run.id))?.device === 'Laptop', 'so does the tablet');
  assert.equal((await tablet.call(`/api/devices/chats/${run.id}`, { action: 'stop' })).status, 409);
  assert.equal(await laptop.chat(run.id), undefined);
  laptop.network.release = true;
  await tablet.until(async () => (await tablet.shared()).threads.some(item => item.id === run.id) && !await tablet.chat(run.id), 'then its answer');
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

test('a request that arrives while a device stops is told to come back, not that something broke', slow, async t => {
  const server = await serverProcess(t), pc = await computer(t, server, 'PC');
  pc.http.devices.door.stop();
  const answer = await pc.call('/api/devices');
  assert.equal(answer.status, 503);
  assert.match(answer.body.error, /is stopping/);
  pc.http.devices.door.db.open();
});

test('a token opens only what it was given', slow, async t => {
  const server = await serverProcess(t), send = sendTo(server);
  const { code } = await server.control({ action: 'pair', access: ['run'] });
  const post = async (path, data, token) => { const response = await send(`${origin}/api/sync/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(data) }); return { status: response.status, body: await response.json() }; };
  const { body: { token } } = await post('pair', { code, name: 'Runner' });
  for (const [path, data] of [['push', { records: [] }], ['erase', {}], ['slot', { key: 'a' }], ['meet', {}], ['release', {}], ['take', {}], ['devices', { action: 'pair' }], ['devices', { action: 'screen' }], ['devices', { action: 'approve', id: 'x', access: ['manage'] }]]) assert.equal((await post(path, data, token)).status, 403, path);
  const hello = (await post('hello', {}, token)).body;
  assert.deepEqual([hello.me.access, hello.profiles], [['run'], []]);
  assert.ok(!('asks' in hello));
  assert.equal((await post('hello', {})).status, 401);
  const answer = await send(`${origin}/api/sync/whoami`);
  assert.deepEqual(Object.keys(await answer.json()).sort(), ['id', 'name', 'staysOn', 'version']);
});

const ownerActions = (device, data) => device.call('/api/devices/manage', { origin, ...data });
const joining = async device => (await device.devices()).joining;

test('one approval connects a computer, which gets exactly what was approved', slow, async t => {
  const server = await serverProcess(t), owner = await computer(t, server, 'Owner'), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet');
  await owner.join([home, 'manage']);
  const ask = device => device.call('/api/devices/join', { origin, name: device.name });
  const { joining: first } = (await ask(laptop)).body;
  assert.deepEqual([first.state, first.device], ['waiting', 'Shed']);
  assert.equal((await ask(tablet)).body.joining.state, 'waiting');
  const { asks } = await owner.until(async () => { const [known] = (await owner.devices()).servers; return known.asks.length === 2 && known; }, 'the owner sees both');
  const [mine, other] = [asks.find(item => item.name === 'Laptop'), asks.find(item => item.name === 'Tablet')];
  assert.notEqual(mine.number, other.number);
  assert.equal(first.number, mine.number);
  assert.equal((await ownerActions(laptop, { action: 'approve', id: mine.id, access: ['manage'] })).status, 404);
  assert.equal((await ownerActions(owner, { action: 'approve', id: mine.id, access: [home, 'run'] })).status, 200);
  assert.equal((await ownerActions(owner, { action: 'approve', id: mine.id, access: ['manage'] })).status, 409);
  const { device } = await laptop.until(async () => { const found = await joining(laptop); return found?.state === 'connected' && found; }, 'the laptop joins');
  assert.deepEqual([device.name, device.access, device.profiles.map(({ name, open }) => [name, open])], ['Shed', ['run'], [['Personal', false]]]);
  await laptop.call('/api/devices/joining', { action: 'done' });
  assert.equal(await joining(laptop), null);
  assert.equal((await ownerActions(laptop, { action: 'devices' })).status, 403);
  assert.equal((await ownerActions(owner, { action: 'decline', id: other.id })).status, 200);
  await tablet.until(async () => (await joining(tablet)).state === 'declined', 'the tablet is told');
  assert.deepEqual((await tablet.devices()).servers, []);
  assert.equal((await ask(laptop)).body.joining.state, 'connected');
  assert.equal((await ownerActions(owner, { action: 'devices' })).body.length, 2);
});

const signIn = (server, form, search = '') => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: server.port, path: `/pair${search}`, method: 'POST', headers: { host: new URL(origin).host, origin, 'content-type': 'application/x-www-form-urlencoded' } }, res => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location, cookies: res.headers['set-cookie'], cookie: res.headers['set-cookie']?.[0].split(';')[0] }); });
  req.on('error', reject); req.end(form);
});

test('a connection is switched on for another device only by one that manages it, and each says what it has', slow, async t => {
  const server = await serverProcess(t), owner = await computer(t, server, 'Owner'), guest = await computer(t, server, 'Guest');
  await owner.join([home, 'run', 'manage']); await guest.join([home, 'run']);
  const forge = async device => (await device.devices()).servers[0].connections?.find(({ id }) => id === 'forge');
  const listed = await owner.until(() => forge(owner), 'connections'); assert.deepEqual([listed.on, listed.state], [false, 'off']);
  const refused = await guest.call('/api/devices/connection', { origin, id: 'forge', on: true }); assert.equal(refused.status, 403);
  const { status, body } = await owner.call('/api/devices/connection', { origin, id: 'forge', on: true });
  assert.deepEqual([status, body.on], [200, true]); assert.equal(body.state, 'missing');
  await guest.until(async () => (await forge(guest))?.on, 'the switch on the guest');
  assert.equal((await owner.devices()).self.connections.find(({ id }) => id === 'forge').on, false);
  const { body: { url } } = await owner.call('/api/devices/screen', { origin, show: 'devices' }), link = new URL(url);
  assert.equal(link.searchParams.get('show'), 'devices');
  const { body: other } = await owner.call('/api/devices/screen', { origin, show: '//elsewhere.test' }); assert.equal(new URL(other.url).search, '');
});

test('the changes of a chat are read live from the device it ran on, only by one that may see that chat', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), other = await computer(t, server, 'Other'), viewer = await computer(t, server, 'Viewer');
  await laptop.join([home, 'run']); await laptop.keep(); await other.join(['run']); await viewer.join([home]); await viewer.keep();
  const { id } = await laptop.send('Change the value', { kind: 'change', projectId: laptop.project.id }); await over(laptop, id);
  const read = (device, run = id) => device.call('/api/devices/diff', { origin, run }), { status, body } = await read(laptop);
  assert.equal(status, 200); assert.match(body.diff, /\+changed there/);
  assert.equal((await read(other)).status, 409); assert.notEqual((await read(viewer)).status, 200); assert.equal((await read(laptop, home)).status, 409);
  assert.ok(!JSON.stringify([await laptop.shared(), await laptop.devices(), (await laptop.call(`/api/shared/chats/${id}`)).body]).includes('changed there'));
  laptop.network.offline = true; const gone = await read(laptop); assert.equal(gone.status, 502); assert.match(gone.body.error, /Could not reach/);
});

test('a link to one chat opens it in the profile that keeps it, and nowhere else', slow, async t => {
  const server = await serverProcess(t), owner = await computer(t, server, 'Owner'); await owner.join([home, 'run', 'manage']); await owner.keep();
  const { body: { url } } = await owner.call('/api/devices/screen', { origin, show: `chat-${home}` }), link = new URL(url);
  assert.deepEqual([link.searchParams.get('show'), link.searchParams.get('profile')], [`chat-${home}`, home]);
  const { status, location, cookies } = await signIn(server, new URLSearchParams(link.hash.slice(1)).toString(), link.search);
  assert.deepEqual([status, location], [303, `/chat/${home}`]); assert.ok(cookies.some(cookie => cookie.startsWith(`__Host-dispatch-profile=${home};`)));
  for (const show of ['chat-../../x', 'chat-', `chat-${home}/../x`]) assert.equal(new URL((await owner.call('/api/devices/screen', { origin, show })).body.url).search, '');
});

test('a computer opens the other device’s screen with its own approval, and loses both together', slow, async t => {
  const server = await serverProcess(t), owner = await computer(t, server, 'Owner'), send = sendTo(server);
  await owner.join(['manage']);
  const { body: { url } } = await owner.call('/api/devices/screen', { origin }), form = new URLSearchParams(new URL(url).hash.slice(1)).toString();
  const { status, cookie } = await signIn(server, form);
  assert.equal(status, 303);
  const workspace = () => send(`${origin}/api/workspace`, { headers: { cookie } }).then(({ status: code }) => code);
  assert.equal(await workspace(), 200);
  const listed = await server.control({ action: 'devices' });
  assert.deepEqual(listed.map(item => [item.name, item.kind]), [['Owner', 'computer']]);
  await server.control({ action: 'access', id: listed[0].id, access: ['run'] });
  assert.equal(await workspace(), 401);
});

const page = { title: 'Late invoices', html: '<p>Late</p>', reads: [] };
const stored = async (t, access = [home, 'run'], options) => {
  const server = await serverProcess(t, options), laptop = await computer(t, server, 'Laptop'), tablet = await computer(t, server, 'Tablet');
  for (const device of [laptop, tablet]) { await device.join(access); await device.keep(); await device.until(async () => (await device.shared()).synced, 'level'); }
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
  await laptop.live.settingsRegistry.set('desktop.home', [{ id: 'active', w: 2, h: 1 }, { id: 'terminal', w: 3, h: 1 }]);
  await tablet.until(() => JSON.stringify(tablet.live.widgets.home) === '[{"id":"terminal","w":3,"h":1}]', 'the layout arrives');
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
  const { laptop } = await stored(t, [home]);
  await laptop.live.settingsRegistry.set('director.workflows', [{ workspaceId: 'all', source: 'briefing', mode: 'observe', trigger: 'manual' }]);
  const [listed] = await laptop.until(async () => { const { workflows } = await laptop.shared(); return workflows.length && workflows; }, 'listed');
  const refused = await laptop.call(`/api/shared/workflows/${listed.id}`, { runsOn: 'server' });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /has not allowed this computer/);
});

test('each scheduled time is handed to one computer, however often it is asked for', () => {
  const db = new DatabaseSync(':memory:'), server = new ProfileKeeper({ db, records: new RecordStore(db), identity: new ProfileIdentity(db) });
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

test('a moment without an answer is not a device that is off', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'), { servers } = laptop.http.devices;
  await laptop.join(['run']);
  await laptop.until(async () => (await laptop.devices()).servers[0].online, 'online');
  servers.stop(); await servers.rounds.get(origin)?.running;
  const [saved] = servers.list(), refused = error => Object.assign(new Error('no'), { status: 502, ...error });
  assert.equal(servers.mayBeBack({ online: true, seen: Date.now() }, refused()), true);
  assert.equal(servers.mayBeBack({ online: true, seen: Date.now() }, refused({ status: 401 })), false);
  assert.equal(servers.mayBeBack({ online: true, seen: Date.now() - 60_000 }, refused()), false);
  assert.equal(servers.mayBeBack({ online: false, seen: Date.now() }, refused()), false);
  laptop.network.offline = true;
  servers.known.get(saved.origin).seen = Date.now() + 60_000;
  await servers.visit(saved.origin);
  assert.equal(servers.overview()[0].online, true);
  assert.ok(servers.pace(saved.origin, 0) <= servers.everyMs);
  servers.known.get(saved.origin).seen = 1;
  await servers.visit(saved.origin);
  assert.equal(servers.overview()[0].online, false);
  servers.known.clear();
  assert.equal(servers.overview()[0].online, true);
});

const started = async (t, access, { keep = true, starter = {} } = {}) => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop'); await laptop.join(access); if (keep) await laptop.keep();
  await server.tell({ starter }); await laptop.until(async () => (await laptop.devices()).servers[0]?.online, 'the server answers');
  const create = input => laptop.call('/api/devices/made', { action: 'create', origin, connector: 'kit', name: 'Paper Boat', idea: 'Fold it.', confirmed: true, ...input });
  return { server, laptop, create, made: async () => (await laptop.devices()).made, there: async () => (await server.tell({ starter: {} })).projects };
};

for (const [what, keep] of [['that keeps the profile', true], ['that keeps another profile', false]])
  test(`something new is made from this computer on a server ${what}, and its chat runs in it there`, slow, async t => {
    const { server, laptop, create, made, there } = await started(t, [home, 'run', 'manage'], { keep });
    const { status, body } = await create(); assert.equal(status, 200, JSON.stringify(body)); assert.equal(body.prompt, 'Start Paper Boat. Fold it.'); assert.ok(body.project.path.startsWith(server.dir));
    const [row] = await made(); assert.deepEqual([row.id, row.name, row.origin, row.remote, row.problem], [body.project.id, 'Paper Boat', origin, null, null]);
    assert.ok(!laptop.live.projects.some(({ name }) => name === 'Paper Boat')); assert.equal((await server.runs()).length, 0);
    const { id } = await laptop.send('Change the value', { projectId: row.id, kind: 'change' }); await over(laptop, id);
    const boat = (await there()).find(({ name }) => name === 'Paper Boat'), changed = await laptop.call('/api/devices/diff', { origin, run: id }); assert.match(changed.body.diff ?? JSON.stringify(changed.body), /changed there/); assert.match(row.id, new RegExp(boat.id));
  });

test('a private repository made there gets its address here, and the profile lists it', slow, async t => {
  const { laptop, create, made } = await started(t, [home, 'run', 'manage'], { starter: { host: { address: 'https://code.example/me/paper-boat.git' } } }), { body } = await create({ host: true }), address = 'code.example/me/paper-boat'; assert.equal(body.problem, null);
  await laptop.until(async () => (await made())[0].remote === address, 'its address is known');
  const listed = await laptop.until(async () => (await laptop.shared()).repositories.find(({ remote }) => remote === address), 'the profile lists it'); assert.deepEqual([listed.name, listed.origins], ['Paper Boat', [origin]]);
  const { id } = await laptop.send('Explain it', { projectId: body.project.id }); await over(laptop, id);
  const thread = await laptop.until(async () => (await laptop.shared()).threads.find(item => item.id === id), 'the answer arrives'); assert.deepEqual(thread.repositories, ['Paper Boat']);
});

test('a private repository that failed there is remembered here and there, and tried again from here', slow, async t => {
  const { server, laptop, create, made } = await started(t, [home, 'run', 'manage'], { starter: { host: { fails: 'The token may not create repositories.' } } });
  const { body } = await create({ host: true }), id = body.project.id; assert.match((await made())[0].problem.message, /may not create/);
  await server.kill(); await laptop.until(async () => !(await laptop.devices()).servers[0].online, 'the server is away'); assert.equal((await laptop.call('/api/devices/made', { id, action: 'retry' })).status, 502); assert.match((await made())[0].problem.message, /may not create/);
});

test('a note settled on the server itself, and a repository taken off there, reach this computer', slow, async t => {
  const { server, laptop, create, made } = await started(t, [home, 'run', 'manage'], { starter: { host: { fails: 'No.' } } }); const { body } = await create({ host: true }), id = body.project.id;
  const again = await laptop.call('/api/devices/made', { id, action: 'retry' }); assert.equal(again.body.problem.message, 'No.');
  await server.tell({ starter: { host: { fails: null } } }); assert.deepEqual((await laptop.call('/api/devices/made', { id, action: 'retry' })).body, { problem: null }); assert.equal((await made())[0].problem, null);
  await server.tell({ rest: 'Paper Boat' }); await laptop.until(async () => !(await made()).length, 'it is gone here');
  assert.equal((await laptop.call('/api/devices/chats', { origin, input: 'Hello', projectId: id })).status, 409);
});

test('a refusal there is said here, and a server that goes away in the middle leaves no guess', slow, async t => {
  const { server, laptop, create, made } = await started(t, [home, 'run', 'manage']); await create();
  const taken = await create(); assert.notEqual(taken.status, 200); assert.match(taken.body.error, /already a folder named paper-boat/); assert.match((await create({ name: '../out' })).body.error, /name of up to 60/);
  laptop.network.loseReply = path => path.endsWith('/api/starters'); const lost = await create({ name: 'Kite' }); assert.equal(lost.status, 502); assert.match(lost.body.error, /not known whether Kite was made/);
  laptop.network.loseReply = null; assert.match((await create({ name: 'Kite' })).body.error, /already a folder named kite/);
  await server.tell({ starter: { kit: { hangs: true } } }); const cut = create({ name: 'Drum' }); await new Promise(resolve => setTimeout(resolve, 300)); await server.kill(); assert.match((await cut).body.error, /not known whether Drum was made/);
  const off = await create({ name: 'Drum' }); assert.equal(off.status, 502); assert.match(off.body.error, /Could not reach/); assert.equal((await made()).length, 1);
});

test('only a device that manages the server makes something there or hears about it', slow, async t => {
  const { server, laptop, create, made } = await started(t, [home, 'run']); const refused = await create(); assert.equal(refused.status, 403); assert.deepEqual(await made(), []);
  const [player] = (await server.tell({ starter: {} })).projects; laptop.engine.store.state.madeThere = [{ id: player.id, origin, name: 'Guess', remote: null, problem: null }];
  await new Promise(resolve => setTimeout(resolve, 200)); assert.equal((await made())[0].name, 'Guess');
});

test('an agent hands work to the other device, and its answer comes back to the chat', slow, async t => {
  const server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(['run']);
  await laptop.until(async () => (await laptop.devices()).servers[0]?.online && (await laptop.devices()).servers[0].access.includes('run'), 'online');
  const run = await laptop.live.create({ projectId: laptop.project.id, input: 'Build it on the Shed', kind: 'answer' }, { director: true });
  await laptop.until(() => run.status === 'ready', 'the chat answered');
  const { devices: [there] } = await laptop.live.handoffs.call(run, { action: 'places' });
  assert.deepEqual([there.name, there.on, there.mayRunChats, there.system], ['Shed', true, true, process.platform]);
  assert.ok(Array.isArray(there.tools));
  await laptop.live.handoffs.call(run, { action: 'offer', title: 'Build it', prompt: 'Why is the player late?', where: 'device', device: 'Shed', reason: 'It has the tools.' });
  const shown = async () => (await laptop.call('/api/workspace')).body.handoffs[0], { id } = await shown();
  assert.equal((await server.runs()).length, 0);
  assert.equal((await laptop.call(`/api/handoffs/${id}`, { action: 'send', where: 'device', origin, prompt: 'Why is the player late?' })).status, 200);
  await laptop.until(async () => (await shown()).progress.status === 'done', 'the answer is back');
  assert.equal((await shown()).progress.answer, 'server answered');
  assert.deepEqual((await server.runs()).map(item => [item.id, item.input]), [[id, 'Why is the player late?']]);
  const { body: { runId } } = await laptop.call(`/api/handoffs/${id}`, { action: 'return' });
  await laptop.until(() => laptop.engine.runs.find(item => item.id === runId)?.status === 'ready', 'the chat carried on');
});
