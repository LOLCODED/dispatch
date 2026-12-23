import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../src/engine.mjs';
import { createServer } from '../src/server.mjs';
import { hostOrigin, HostAccess } from '../src/host-access.mjs';

const origin = 'https://desk.example.test';
const operator = 'Bearer private-control';
async function setup(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'dispatch-host-'));
  const engine = new Engine({ dataDir, desktop: true });
  const desktop = { resources: '.', origin, token: 'private-control' };
  const server = createServer(engine, { desktop });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.stopDesktop();
    server.close(); server.closeAllConnections();
    await engine.shutdown();
    engine.store.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const port = server.address().port, send = client(port);
  const control = async (action, id) => {
    const response = await send('/api/host/devices', { headers: { host: '127.0.0.1:' + port, authorization: operator, origin: '' }, data: { action, id } });
    assert.equal(response.status, 200);
    return JSON.parse(response.text);
  };
  const pair = code => send('/pair', { data: new URLSearchParams({ name: 'Phone', code }) });
  return { send, control, pair, engine, dataDir, port };
}

function client(port) {
  return function send(path, { headers, data, stream = false } = {}) {
    const form = data instanceof URLSearchParams;
    const payload = form ? data.toString() : JSON.stringify(data);
    return new Promise((resolve, reject) => {
      const req = request({ host:'127.0.0.1', port, method: data ? 'POST' : 'GET', path,
        headers: { host: new URL(origin).host, ...(data && { origin, 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }), ...headers } }, res => {
        if (stream) return resolve(res);
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      if (headers?.origin === '') req.removeHeader('origin');
      req.on('error', reject);
      req.end(payload);
    });
  };
}

test('host start checks its build and paired devices survive a service restart', { timeout: 30000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-host-start-'));
  const file = join(dir, 'desktop.json'), env = { ...process.env, HOME: dir, SHELL: '/bin/sh' };
  const args = ['bin/host.mjs', 'start', '--origin', origin, '--port', '0', '--data-dir', dir];
  let child;
  t.after(async () => {
    if (child?.exitCode === null) { const stopped = once(child, 'exit'); child.kill(); await stopped; }
    rmSync(dir, { recursive: true, force: true });
  });
  if (!existsSync('.dispatch-build/target/release/dispatch-terminal') || !existsSync('dist/client/index.html')) {
    await assert.rejects(promisify(execFile)(process.execPath, args, { env }), /Run npm run host:build/);
    assert.ok(!existsSync(file));
    return;
  }
  const start = async () => {
    child = spawn(process.execPath, args, { env, stdio: 'ignore' });
    while (!existsSync(file) && child.exitCode === null) await delay(25);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(data.pid, child.pid);
    assert.equal(data.origin, origin);
    return client(data.port);
  };
  const send = await start();
  const { stdout } = await promisify(execFile)(process.execPath, ['bin/host.mjs', 'pair', '--data-dir', dir], { env });
  const code = /Pairing code: (\S+)/.exec(stdout)[1];
  const login = await send('/pair', { data: new URLSearchParams({ name: 'Phone', code }) });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const exited = once(child, 'exit');
  child.kill();
  assert.deepEqual(await exited, [0, null]);
  assert.ok(!existsSync(file) && !existsSync(join(dir, 'server.lock')));
  const resumed = await start();
  assert.equal((await resumed('/api/workspace', { headers: { cookie } })).status, 200);
  assert.equal((await resumed('/api/workspace')).status, 401);
});

test('host commands pair, list and revoke in the selected environment', async t => {
  const { dataDir, port, pair, control, send } = await setup(t);
  writeFileSync(join(dataDir, 'desktop.json'), JSON.stringify({ port, token: 'private-control', origin }), { mode: 0o600 });
  const run = async (...args) => (await promisify(execFile)(process.execPath,
    ['bin/host.mjs', ...args, '--data-dir', dataDir])).stdout;
  const output = await run('pair');
  assert.ok(output.includes(origin));
  assert.doesNotMatch(output, /private-control/);
  assert.equal((await pair(/Pairing code: (\S+)/.exec(output)[1])).status, 303);
  const [{ id }] = await control('devices');
  const list = await run('devices');
  assert.ok(list.includes(id) && list.includes('Phone'));
  assert.doesNotMatch(list, /private-control|digest/);
  const { code } = await control('pair'), sharing = JSON.parse((await send('/api/sync/pair', { headers: { origin: '' }, data: { name: 'Laptop', code } })).text);
  assert.match(await run('devices'), new RegExp(`${sharing.id}.*Laptop.*shares chats.*until revoked`));
  assert.match(await run('revoke', sharing.id), /Device revoked/);
  assert.match(await run('revoke', id), /Device revoked/);
  assert.deepEqual(await control('devices'), []);
});

test('host accepts only a single HTTPS origin, never a path or credentials', () => {
  assert.equal(hostOrigin(origin + '/').origin, origin);
  for (const address of [undefined, 'http://desk.example.test', origin + '/path', origin + '?q=1', 'https://me@desk.example.test', origin + '#fragment'])
    assert.throws(() => hostOrigin(address), /HTTPS/);
});

test('only a fresh, single-use code pairs a device and origin checks protect all writes', async t => {
  const { send, control, pair, engine } = await setup(t);
  const form = await send('/', { headers: { accept: 'text/html' } });
  assert.match(form.text, /Pair this device/);
  assert.doesNotMatch(form.text, /private-control/);
  assert.equal((await send('/api/workspace')).status, 401);
  assert.equal((await send('/api/workspace', { headers: { authorization: 'Basic ' + Buffer.from('desktop:private-control').toString('base64') } })).status, 401);
  assert.equal((await send('/api/host/devices', { headers: { authorization: operator }, data: { action: 'pair' } })).status, 403);
  const old = await control('pair'), { code } = await control('pair');
  assert.equal((await pair(old.code)).status, 403);
  assert.equal((await pair('invalid')).status, 403);
  const result = await pair(code);
  assert.equal(result.status, 303);
  assert.equal((await pair(code)).status, 403);
  const field = result.headers['set-cookie'][0];
  assert.match(field, /^__Host-dispatch=.+; Path=\/; Secure; HttpOnly; SameSite=Strict;/);
  const cookie = field.split(';')[0];
  const state = await send('/api/workspace', { headers: { cookie } });
  assert.equal(JSON.parse(state.text).hosted, true);
  assert.equal(JSON.parse(state.text).staged, null);
  assert.equal((await send('/api/desktop/quit', { headers: { cookie }, data: { confirmed: true } })).status, 403);
  assert.equal((await send('/api/folders/pick', { headers: { cookie }, data: {} })).status, 403);
  assert.equal((await send('/api/runs/abc/open', { headers: { cookie }, data: {} })).status, 403);
  assert.equal((await send('/api/host/devices', { headers: { cookie }, data: { action: 'pair' } })).status, 403);
  assert.equal((await send('/api/workspace', { headers: { cookie, host: 'other.test' } })).status, 403);
  for (const foreign of ['https://other.test', 'null', '']) {
    assert.equal((await send('/disconnect', { headers: { cookie, origin: foreign }, data: {} })).status, 403);
  }
  const devices = await control('devices');
  assert.equal(devices.length, 1);
  assert.deepEqual(Object.keys(devices[0]).sort(), ['expires','id','name']);
  assert.equal(devices[0].name, 'Phone');
  const record = engine.store.db.prepare('SELECT digest FROM devices').get();
  assert.ok(!cookie.includes(record.digest));
  assert.equal((await send('/disconnect', { headers: { cookie }, data: {} })).status, 303);
  assert.equal((await send('/api/workspace', { headers: { cookie } })).status, 401);
  assert.deepEqual(await control('devices'), []);
});

test('revocation ends an open stream and leaves a second device paired', { timeout: 12000 }, async t => {
  const { control, send, pair, engine } = await setup(t);
  const login = async () => (await pair((await control('pair')).code)).headers['set-cookie'][0].split(';')[0];
  const cookie = await login(), [{ id }] = await control('devices');
  const other = await login();
  engine.runs.push({ id: 'abc', status: 'blocked', events: [] });
  const stream = await send('/api/runs/abc/events', { headers: { cookie }, stream: true });
  assert.equal(stream.statusCode, 200);
  stream.resume();
  const ended = once(stream, 'end');
  await control('revoke', id);
  await ended;
  assert.equal((await send('/', { headers: { cookie } })).status, 401);
  assert.equal((await send('/api/settings', { headers: { cookie: other } })).status, 200);
});

test('pairing expires and failed attempts invalidate the outstanding code', async t => {
  const { engine } = await setup(t);
  const host = new HostAccess(origin, engine.store.db);
  const attempt = async code => {
    const form = new URLSearchParams({ name: 'Laptop', code });
    const req = Object.assign([form.toString()], { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    let status;
    await host.pair(req, { writeHead(s) { status = s; }, end() {} });
    return status;
  };
  const first = host.control({ action: 'pair' });
  host.pending.expires = Date.now() - 1;
  assert.equal(await attempt(first.code), 403);
  const second = host.control({ action: 'pair' });
  for (let i = 0; i < 10; i++) assert.equal(await attempt('wrong'), 403);
  assert.equal(await attempt(second.code), 403);
});
