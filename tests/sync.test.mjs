import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../src/engine.mjs';
import { createServer } from '../src/server.mjs';
import { git } from '../src/local-tools.mjs';
import { liveFixture, settle } from './live-double.mjs';

const origin = 'https://sync.example.test', host = 'sync.example.test';

function send(port, state = {}) {
  return (address, { method, headers = {}, body }) => new Promise((resolve, reject) => {
    if (state.offline) { reject(new Error('offline')); return; }
    const url = new URL(address), req = request({ host: '127.0.0.1', port, path: url.pathname + url.search, method, headers: { ...headers, host } }, async res => {
      let text = ''; for await (const chunk of res) text += chunk;
      resolve({ ok: res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(text) });
    });
    req.on('error', reject); req.end(body);
  });
}

async function listen(t, engine, desktop) {
  const server = createServer(engine, { desktop: { resources: '.', token: 'test', ...desktop } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.stopDesktop(); server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  const call = async (path, data) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: data ? 'POST' : 'GET', headers: { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64'), ...(data && { 'content-type': 'application/json' }) }, ...(data && { body: JSON.stringify(data) }) });
    return { status: response.status, body: await response.json() };
  };
  return { server, port, call };
}

async function hostFixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'dispatch-sync-')), engine = new Engine({ dataDir, desktop: true });
  t.after(async () => { await engine.shutdown(); rmSync(dataDir, { recursive: true, force: true }); });
  const { port } = await listen(t, engine, { origin });
  const control = async data => (await fetch(`http://127.0.0.1:${port}/api/host/devices`, { method: 'POST', headers: { authorization: 'Bearer test', 'content-type': 'application/json' }, body: JSON.stringify(data) })).json();
  return { port, engine, control };
}

async function device(t, server, name) {
  const network = {}, setup = await liveFixture(t, { desktop: true, project: { name: 'player' }, behavior: ({ prompt }) => ({ sessionId: `${name}-session`, outcome: 'completed', summary: `${name} answered: ${prompt.slice(-20)}` }) });
  await git(setup.project.repositoryPath, ['remote', 'add', 'origin', name === 'Laptop' ? 'git@example.com:team/player.git' : 'https://example.com/team/player']);
  const api = await listen(t, setup.engine, { sync: { send: send(server.port, network), everyMs: 40 } });
  const connect = async () => {
    const joined = await api.call('/api/devices/join', { origin, name, code: (await server.control({ action: 'pair' })).code });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    api.server.devices.sync.begin({ origin, profile: joined.body.joining.device.profiles[0].id });
    return joined;
  };
  const shared = async () => (await api.call('/api/workspace')).body.shared;
  const until = async (check, what) => { for (let i = 0; i < 160; i++) { const value = await shared(); if (check(value)) return value; await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail(`${name}: ${what}`); };
  const ask = async input => { const run = await setup.live.create({ input, kind: 'answer' }, { director: true }); await settle(setup.engine, run); return run; };
  return { ...setup, ...api, name, network, connect, shared, until, ask };
}

const has = id => shared => shared.threads?.some(thread => thread.latest.id === id);

test('a local profile makes no request and stores no record', async t => {
  let calls = 0;
  const { engine, live } = await liveFixture(t, { desktop: true });
  const { call, port } = await listen(t, engine, { sync: { send: async () => { calls++; }, everyMs: 5 } });
  const run = await live.create({ input: 'Why?', kind: 'answer' }, { director: true });
  await settle(engine, run);
  for (const path of ['/chats', '/chats/all', '/running', '/projects/a1', '/shared/a1']) {
    const page = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64') } });
    assert.notEqual(page.status, 404, path);
  }
  assert.deepEqual((await call('/api/workspace')).body.shared, { state: 'local' });
  assert.equal(engine.store.db.prepare('SELECT COUNT(*) AS n FROM sync_records').get().n, 0);
  assert.equal(calls, 0);
});

test('a chat moves between two devices, survives being offline and forks when both reply', { timeout: 60000 }, async t => {
  const server = await hostFixture(t), laptop = await device(t, server, 'Laptop'), pc = await device(t, server, 'PC');
  const first = await laptop.ask('Why is ghp_abcdefghijklmnopqrstuvwxyz rounded twice?');
  assert.equal((await laptop.connect()).status, 200);
  assert.equal((await pc.connect()).status, 200);
  assert.equal(statSync(join(laptop.engine.dataDir, 'sync.json')).mode & 0o777, 0o600);
  await pc.until(has(first.id), 'the laptop chat arrives');
  const chat = (await pc.call(`/api/shared/chats/${first.id}`)).body;
  assert.match(chat.turns[0].request, /\[REDACTED\] rounded twice/);
  assert.match(chat.turns[0].answer, /Laptop answered/);
  const { status, body } = await pc.call(`/api/shared/chats/${chat.id}/messages`, { input: 'What about refunds?' });
  assert.equal(status, 201);
  const reply = pc.engine.get(body.id);
  await settle(pc.engine, reply);
  const prompt = pc.adapter.calls.at(-1).prompt;
  assert.match(prompt, /never authorization/);
  assert.match(prompt, /Laptop answered/);
  assert.match(prompt, /What about refunds\?/);
  await laptop.until(has(reply.id), 'the reply comes back');
  assert.deepEqual((await laptop.shared()).threads.map(thread => [thread.id, thread.latest.deviceName]), [[first.id, 'PC']]);

  pc.network.offline = true;
  const away = (await pc.call(`/api/shared/chats/${first.id}/messages`, { input: 'Offline reply' })).body, here = (await laptop.call(`/api/shared/chats/${first.id}/messages`, { input: 'Laptop reply' })).body;
  await settle(pc.engine, pc.engine.get(away.id)); await settle(laptop.engine, laptop.engine.get(here.id));
  await pc.until(shared => shared.state === 'problem' && shared.waiting > 0, 'offline work waits');
  pc.network.offline = false;
  const both = shared => has(away.id)(shared) && has(here.id)(shared);
  const [onLaptop, onPc] = [await laptop.until(both, 'the offline reply arrives'), await pc.until(both, 'the laptop reply arrives')];
  assert.equal(onLaptop.threads.length, 2);
  assert.deepEqual(onLaptop.threads.map(({ id, forkOf }) => [id, forkOf]).sort(), onPc.threads.map(({ id, forkOf }) => [id, forkOf]).sort());
  assert.equal(onLaptop.threads.filter(thread => thread.forkOf === first.id).length, 1);
});

test('names and projects travel, and a revoked device stops', { timeout: 60000 }, async t => {
  const server = await hostFixture(t), laptop = await device(t, server, 'Laptop'), pc = await device(t, server, 'PC');
  const run = await laptop.ask('Fix AB#9999');
  await laptop.connect(); await pc.connect();
  await pc.until(has(run.id), 'the chat arrives');
  assert.equal((await pc.call(`/api/shared/chats/${run.id}`, { title: 'Late invoices', pinned: true, project: { name: 'AB#9999', ticket: 'AB#9999' } })).status, 200);
  const [thread] = (await laptop.until(shared => shared.threads?.[0]?.title === 'Late invoices', 'the new name arrives')).threads;
  assert.deepEqual([thread.pinned, thread.project.name], [true, 'AB#9999']);
  assert.equal((await laptop.call(`/api/board/items/${run.id}`, { title: 'Invoices' })).status, 200);
  await pc.until(shared => shared.threads[0].title === 'Invoices', 'a sidebar rename arrives');
  const devices = await server.control({ action: 'devices' });
  assert.deepEqual(devices.map(item => item.name).sort(), ['Laptop', 'PC']);
  await server.control({ action: 'revoke', id: devices.find(item => item.name === 'PC').id });
  await pc.until(shared => shared.problem?.revoked, 'the PC is told');
  assert.equal((await pc.call('/api/devices/profile', { keepOn: '' })).body.state, 'kept');
  assert.ok((await pc.shared()).threads.some(thread => thread.id === run.id));
  assert.equal((await laptop.call('/api/shared/disconnect', { erase: true })).body.state, 'local');
  assert.equal(server.engine.store.db.prepare("SELECT COUNT(*) AS n FROM sync_records WHERE kind='turn'").get().n, 0);
  assert.ok(laptop.engine.get(run.id));
});

test('a sync token opens nothing but the sync address', async t => {
  const server = await hostFixture(t), ask = send(server.port), { code } = await server.control({ action: 'pair' });
  const post = (path, data, headers) => ask(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
  assert.equal((await post('/api/sync/pair', { code: 'wrong', name: 'X' })).status, 403);
  assert.equal((await post('/api/sync/pair', { code, name: 'X' }, { origin })).status, 403);
  const { token } = await (await post('/api/sync/pair', { code, name: 'X' })).json(), headers = { authorization: `Bearer ${token}`, 'x-dispatch-profile': '00000000-0000-4000-8000-000000000001' };
  assert.equal((await post('/api/sync/pair', { code, name: 'Y' })).status, 403);
  assert.equal((await ask(`${origin}/api/workspace`, { method: 'GET', headers })).status, 401);
  assert.equal((await post('/api/terminals', {}, { ...headers, origin })).status, 401);
  assert.equal((await ask(`${origin}/api/sync/changes?since=0`, { method: 'GET' })).status, 401);
  assert.equal((await post('/api/sync/push', { records: [{ kind: 'file' }] }, headers)).status, 400);
  assert.equal((await post('/api/sync/push', { records: [{ kind: 'chat', id: 'a1', at: Date.now() + 9e8, body: {} }] }, headers)).status, 400);
  assert.ok(!readFileSync(join(server.engine.dataDir, 'device.db')).includes(token));
});
