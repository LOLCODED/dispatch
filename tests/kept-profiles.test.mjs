import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appProfiles, switcherProfiles } from '../src/devices/app-profiles.mjs';
import { primaryId, readCatalog, renameProfile, saveCatalog } from '../src/devices/catalog.mjs';
import { freePort } from '../src/devices/network.mjs';
import { openProfile } from '../src/devices/opening.mjs';
import { processAlive } from '../src/process-identity.mjs';
import { computer, origin, sendTo, serverProcess } from './device-double.mjs';

const slow = { timeout: 90_000 }, host = new URL(origin).host;
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
async function until(check, what) { for (let i = 0; i < 300; i++) { const value = await check(); if (value) return value; await delay(40); } assert.fail(what); }

// A real server in its own process, with a further process for each profile on it.
async function realServer(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-real-')), state = { dir, port: null }, file = join(dir, 'desktop.json');
  state.start = async () => {
    state.child = spawn(process.execPath, ['tests/server-process.mjs', dir, origin], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, HOME: dir, SHELL: '/bin/sh' } });
    await until(() => existsSync(file) && readJson(file).pid === state.child.pid, 'the server starts');
    Object.assign(state, readJson(file));
  };
  state.stop = async () => { const gone = once(state.child, 'exit'); state.child.kill('SIGTERM'); await gone; state.port = null; };
  state.control = async data => (await fetch(`http://127.0.0.1:${state.port}/api/host/devices`, { method: 'POST', headers: { authorization: `Bearer ${state.token}`, 'content-type': 'application/json' }, body: JSON.stringify(data) })).json();
  t.after(async () => { if (state.port) await state.stop(); rmSync(dir, { recursive: true, force: true }); });
  await state.start();
  return state;
}

function browse(server, path, { data, form, cookie, stream, page } = {}) {
  return new Promise((resolve, reject) => {
    const body = form ? new URLSearchParams(form).toString() : data && JSON.stringify(data);
    const req = request({ host: '127.0.0.1', port: server.port, path, method: body ? 'POST' : 'GET', headers: { host, ...(page && { accept: 'text/html' }), ...(cookie && { cookie }), ...(body && { origin, 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }) } }, async res => {
      if (stream) return resolve(res);
      let text = ''; for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode, headers: res.headers, text });
    });
    req.on('error', reject); req.end(body);
  });
}
const cookieIn = response => response.headers['set-cookie'][0].split(';')[0];
const move = (device, keepOn) => device.call('/api/devices/profile', { keepOn });
const called = (device, name) => saveCatalog(device.engine.dataDir, renameProfile(readCatalog(device.engine.dataDir), primaryId, name));
const names = device => device.devices().then(({ servers }) => servers[0].profiles.map(profile => profile.name));

test('a profile moves to a server, opens on another computer, and moves back with everything in it', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), laptop = await computer(t, server, 'Laptop');
  called(pc, 'Work');
  const chat = await pc.ask('Why is the player late?');
  await pc.join([primaryId, 'manage', 'run']);
  assert.deepEqual(appProfiles(server.dir).map(profile => profile.name), ['Personal']);
  const [first] = appProfiles(server.dir);
  assert.notEqual(first.id, primaryId);
  const moved = await move(pc, origin);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  await pc.until(async () => { const shared = await pc.shared(); return shared.synced && shared.waiting === 0; }, 'everything is sent');
  await pc.until(async () => (await names(pc)).includes('Work'), 'it is listed there');
  const { profiles: [offered] } = (await pc.devices()).servers[0], [current] = (await pc.devices()).profiles;
  assert.deepEqual([offered.name, offered.open, current.keptOn, current.remote], ['Work', true, origin, offered.id]);
  assert.deepEqual(switcherProfiles(await pc.devices()).map(({ id, name, device }) => [id, name, device?.name]), [[primaryId, 'Work', (await pc.devices()).servers[0].name]]);

  await laptop.join([offered.id]);
  await laptop.keep();
  await laptop.until(async () => (await laptop.shared()).threads?.some(thread => thread.id === chat.id), 'the chat opens on the laptop');
  const reply = (await laptop.call(`/api/shared/chats/${chat.id}/messages`, { input: 'And now?' })).body;
  await pc.until(async () => (await pc.shared()).threads.some(thread => thread.latest.id === reply.id), 'its reply comes back');
  assert.deepEqual((await pc.devices()).profiles[0].openOn.map(item => item.name).slice(1).sort(), ['Laptop', (await pc.devices()).servers[0].name].sort());

  const refused = await move(laptop, '');
  assert.equal(refused.status, 200);
  await laptop.until(async () => (await laptop.shared()).state === 'kept', 'without permission to manage it, the laptop only takes a copy');
  assert.ok((await names(pc)).includes('Work'));
  assert.equal((await move(pc, '')).status, 200);
  assert.equal((await pc.shared()).state, 'kept');
  assert.deepEqual((await pc.shared()).threads.map(thread => [thread.id, thread.latest.id, thread.latest.deviceName]), [[chat.id, reply.id, 'Laptop']]);
  assert.deepEqual(appProfiles(server.dir).map(profile => profile.name), ['Personal']);
  assert.equal(readdirSync(join(server.dir, 'Moved profiles')).length, 1);
});

test('a computer that opened a moved profile is told, and keeps its copy', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), laptop = await computer(t, server, 'Laptop');
  const chat = await pc.ask('Something to keep'), [unused] = await until(() => { const found = appProfiles(server.dir); return found[0].empty && found; }, 'the server describes its empty profile');
  await pc.join(['manage']);
  await move(pc, origin);
  assert.deepEqual(appProfiles(server.dir).map(({ id, name }) => [id, name]), [[unused.id, 'Personal']]);
  await pc.until(async () => (await pc.shared()).synced && (await pc.shared()).waiting === 0, 'sent');
  await pc.until(async () => (await names(pc)).length === 1, 'listed');
  await laptop.join([(await pc.devices()).servers[0].profiles[0].id]);
  await laptop.keep();
  await laptop.until(async () => (await laptop.shared()).threads?.some(thread => thread.id === chat.id), 'it opens');
  assert.equal((await move(pc, '')).status, 200);
  await laptop.until(async () => /no longer kept/.test((await laptop.devices()).profiles[0].status), 'the laptop says so');
  assert.ok((await laptop.shared()).threads.some(thread => thread.id === chat.id));
});

test('a browser sees one profile of a server at a time, and a removed one loses its live streams', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC');
  called(pc, 'Work');
  await pc.join(['manage']);
  await move(pc, origin);
  await until(() => appProfiles(server.dir).length === 2, 'a second profile');
  const { code } = await server.control({ action: 'pair', access: 'full' }), signIn = cookieIn(await browse(server, '/pair', { form: { code, name: 'Phone' } }));
  const seen = async cookie => { const { status, text } = await browse(server, '/api/workspace', { cookie }); assert.equal(status, 200, text); return JSON.parse(text); };
  const state = await seen(signIn), [first, second] = appProfiles(server.dir);
  assert.equal(state.hosted, true);
  assert.ok(state.devices.server);
  assert.deepEqual(state.devices.profiles.filter(profile => profile.current).map(profile => profile.id), [first.id]);
  assert.match(state.devices.self.name, /./);
  const chosen = cookieIn(await browse(server, '/api/devices/open', { cookie: signIn, data: { id: second.id } }));
  assert.deepEqual((await seen(`${signIn}; ${chosen}`)).devices.profiles.filter(profile => profile.current).map(profile => profile.id), [second.id]);
  assert.equal((await browse(server, '/api/devices/open', { cookie: signIn, data: { id: primaryId } })).status, 404);
  for (const path of ['/api/desktop/quit', '/api/folders/pick', '/api/keeper/report', '/api/door/status', '/api/host/devices']) assert.equal((await browse(server, path, { cookie: signIn, data: {} })).status, 403, path);
  assert.equal((await browse(server, '/api/workspace', { cookie: chosen })).status, 401);
  const listed = JSON.parse((await browse(server, '/api/devices/manage', { cookie: signIn, data: { action: 'devices' } })).text);
  assert.deepEqual(listed.map(item => item.name).sort(), ['PC', 'Phone']);
  const live = await browse(server, '/api/terminals/stream', { cookie: signIn, stream: true });
  live.resume();
  if (live.statusCode === 200) { const over = once(live, 'close'); await server.control({ action: 'revoke', id: listed.find(item => item.name === 'Phone').id }); await over; }
});

test('a profile that runs on a server beside the first one answers for its own chats', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), other = await computer(t, server, 'Laptop');
  called(pc, 'Work'); await pc.ask('water the garden'); await pc.join(['manage']); await move(pc, origin); await other.join(['read']);
  const seen = await until(async () => (await other.live.chatReader.find({ id: 'asking' }, 'garden')).found[0], 'the laptop finds it');
  assert.equal(seen.profile, 'Work'); const { messages } = await other.live.chatReader.read({ id: 'asking' }, { ref: seen.ref }); assert.match(messages[0].text, /water the garden/);
});

test('a change goes to the profile that has the chat, and only from a device that may manage the server', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), other = await computer(t, server, 'Laptop');
  called(pc, 'Work'); const chat = await pc.ask('water the garden'); await pc.join(['manage']); await move(pc, origin); await other.join(['read']);
  const steer = (device, id, more) => device.http.devices.servers.steer(origin, id, { key: chat.id, action: 'stop', ...more });
  await until(async () => (await pc.live.chatReader.find({ id: 'asking' }, 'garden')).found.length, 'the server has it');
  await assert.rejects(steer(pc, chat.id), /not on that device/, 'the server only keeps a copy of what ran on the PC'); await assert.rejects(steer(pc, chat.id, { key: 'x' }), /Unsupported/);
  await assert.rejects(steer(pc, primaryId), /not on that device/); await assert.rejects(steer(other, chat.id), /not been allowed/);
});

test('a code from the server’s own terminal lets the first computer approve the next one', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), { code } = await server.control({ action: 'pair' });
  assert.equal((await pc.call('/api/devices/join', { origin, name: 'PC', code })).status, 200);
  const [known] = (await pc.devices()).servers;
  assert.deepEqual([known.access.toSorted(), known.profiles.map(profile => profile.name)], [['manage', 'run'], ['Personal']]);
});

test('projects travel with a profile, with their repositories where those exist, and so do renames and removals', slow, async t => {
  const server = await serverProcess(t), pc = await computer(t, server, 'PC'), laptop = await computer(t, server, 'Laptop');
  for (const device of [pc, laptop]) { await device.join([primaryId, 'run']); await device.keep(); await device.until(async () => (await device.shared()).synced, 'level'); }
  const groups = device => device.http.devices.live.settingsRegistry.get('desktop.workspaces'), save = (device, value) => device.http.devices.live.settingsRegistry.set('desktop.workspaces', value);
  const [repository] = pc.http.devices.live.savedProjects(), id = 'a0000000-0000-4000-8000-000000000001';
  await save(pc, [{ id, name: 'Music', projectIds: [repository.id] }]);
  await laptop.until(async () => groups(laptop).length === 1, 'an empty project arrives');
  assert.deepEqual(groups(laptop).map(group => [group.id, group.name]), [[id, 'Music']]);
  await save(laptop, groups(laptop).map(group => ({ ...group, name: 'Player' })));
  await pc.until(async () => groups(pc)[0].name === 'Player', 'its new name comes back');
  assert.deepEqual(groups(pc)[0].projectIds, [repository.id]);
  await save(pc, []);
  await laptop.until(async () => groups(laptop).length === 0, 'it goes everywhere');
});

test('stopping a server right after it starts leaves no profile behind', slow, async t => {
  const server = await realServer(t), [{ id }] = readCatalog(server.dir).profiles.filter(profile => profile.id !== primaryId), file = join(server.dir, 'Profiles', id, 'desktop.json');
  await until(() => existsSync(join(server.dir, 'Profiles', id, 'service.log')), 'its profile is starting');
  await server.stop();
  await delay(1500);
  assert.equal(existsSync(file) && processAlive(readJson(file).pid), false);
});

test('a server nobody is connected to says so, and a code replaces the request it was asked with', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC'), laptop = await computer(t, server, 'Laptop');
  assert.equal((await pc.call('/api/devices/join', { origin })).body.joining.unattended, true);
  assert.match((await browse(server, '/', { page: true })).text, /Connect your first device/);
  const { code } = await server.control({ action: 'pair' });
  assert.equal((await pc.call('/api/devices/join', { origin, code: 'wrong' })).status, 403);
  assert.equal((await pc.devices()).joining.state, 'waiting');
  assert.equal((await pc.call('/api/devices/join', { origin, code })).body.joining.state, 'connected');
  assert.deepEqual(await server.control({ action: 'requests' }), []);
  assert.equal((await laptop.call('/api/devices/join', { origin })).body.joining.unattended, false);
});

test('a server starts every profile, stops them with itself, and starts again on the same data', slow, async t => {
  const server = await realServer(t), [{ id }] = appProfiles(server.dir), file = join(server.dir, 'Profiles', id, 'desktop.json');
  const { pid } = await until(() => existsSync(file) && readJson(file), 'its profile runs');
  await server.stop();
  assert.equal(processAlive(pid), false);
  await server.start();
  await until(() => existsSync(file) && readJson(file).pid !== pid, 'it runs again');
});

test('a computer opens itself to others only once it answers at its own address', slow, async t => {
  const self = {}, pc = await computer(t, self, 'PC'), laptop = await computer(t, self, 'Laptop'), port = await freePort(4600);
  pc.http.devices.device.update({ port, name: 'Home PC' });
  const share = address => pc.call('/api/devices/share', { on: true, address });
  const refused = await share(origin);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Nothing answers at server\.example\.test yet/);
  assert.equal((await pc.devices()).self.reach, 'off');
  assert.equal((await share('http://server.example.test')).status, 400);
  self.port = port;
  assert.equal((await share(origin)).status, 200);
  assert.deepEqual([(await pc.devices()).self.reach, (await pc.devices()).self.runs], ['on', 'off']);
  const chat = await pc.ask('Kept on the PC');
  await laptop.call('/api/devices/join', { origin });
  const [ask] = await pc.until(async () => { const { asks } = await pc.devices(); return asks.length && asks; }, 'the request shows on the PC');
  assert.equal((await pc.call('/api/devices/manage', { action: 'approve', id: ask.id, access: [primaryId] })).status, 200);
  await laptop.until(async () => (await laptop.devices()).joining?.state === 'connected', 'connected');
  await laptop.keep();
  await laptop.until(async () => (await laptop.shared()).threads?.some(thread => thread.id === chat.id), 'the PC’s chat opens on the laptop');
  await pc.until(async () => (await pc.devices()).profiles[0].openOn.length === 2, 'the PC knows who has it open');
  const answer = await laptop.ask('From the laptop');
  await pc.until(async () => (await pc.shared()).threads?.some(thread => thread.id === answer.id), 'the laptop’s chat reaches the PC');
  assert.equal((await pc.call('/api/devices/share', { on: false })).status, 200);
  await laptop.until(async () => (await laptop.devices()).servers[0].online === false, 'nobody gets in any more');
});

test('opening a profile fills an unused first profile, and adds a copy beside one in use', slow, async t => {
  const server = await realServer(t), pc = await computer(t, server, 'PC');
  await pc.join([appProfiles(server.dir)[0].id]);
  const { id } = (await pc.devices()).servers[0].profiles[0], copy = (await pc.call('/api/devices/open', { origin, id })).body;
  assert.equal(copy.name, 'Personal 2');
  assert.equal((await pc.call('/api/workspace')).body.setupNeeded, false);
  assert.equal(readJson(join(pc.engine.dataDir, 'Profiles', copy.id, 'sync.json')).profile, id);
  assert.ok(!('token' in readJson(join(pc.engine.dataDir, 'Profiles', copy.id, 'sync.json'))));
  assert.deepEqual((await pc.call('/api/devices/open', { origin, id })).body, copy);
  assert.equal((await pc.call('/api/devices/open', { origin, id: primaryId })).status, 404);
  const devices = pc.http.devices, state = pc.engine.store.state, projects = state.projects;
  rmSync(join(pc.engine.dataDir, 'Profiles'), { recursive: true });
  rmSync(join(pc.engine.dataDir, 'profiles.json'));
  state.projects = [];
  assert.deepEqual(openProfile(devices, { origin, id }), { id: primaryId, name: 'Personal' });
  state.projects = projects;
  assert.equal(devices.sync.config.profile, id);
});
