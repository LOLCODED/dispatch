import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { boardDouble } from './extension-double.mjs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { freePort } from '../src/devices/network.mjs';
import { Engine } from '../src/engine.mjs';
import { LiveService } from '../src/live.mjs';
import { rest } from '../src/library/resting.mjs';
import { git } from '../src/local-tools.mjs';
import { createServer } from '../src/server.mjs';
import { hostDouble, starterDouble } from './starter-double.mjs';
import { liveFixture, settle, temporaryRepository, unitCheck, workerDouble } from './live-double.mjs';

export const home = '00000000-0000-4000-8000-000000000001';
export const origin = 'https://server.example.test', remote = 'https://example.com/team/player.git';
// A code host that needs a tool and a sign-in, and has neither.
const codeHost = { id: 'forge', name: 'Forge', status: async () => ({ available: false }), setup: { tool: 'Forge CLI', guide: 'https://forge.example.test', folder: '~/.local/bin', install: { linux: 'true' }, signIn: 'true' },
  actions: { read: { label: 'Read', access: 'read', hooks: { 'delivery.checks': async () => [] } } } };
const host = new URL(origin).host, operator = 'Bearer test', desktop = { authorization: 'Basic ' + Buffer.from('desktop:test').toString('base64') };

export function sendTo(server, state = {}) {
  return (address, { method = 'GET', headers = {}, body, signal } = {}) => new Promise((resolve, reject) => {
    if (state.offline || !server.port) return reject(Object.assign(new Error('offline'), { cause: { code: 'ECONNREFUSED' } }));
    const url = new URL(address), req = request({ host: '127.0.0.1', port: server.port, path: url.pathname + url.search, method, headers: { ...headers, host: state.host ?? host } }, async res => {
      if (url.pathname.startsWith('/api/sync/there/') && !state.loseReply?.(url.pathname)) return resolve(new Response(Readable.toWeb(res), { status: res.statusCode, headers: Object.entries(res.headers).flatMap(([name, value]) => [value].flat().map(item => [name, item])) }));
      let text = ''; for await (const chunk of res) text += chunk;
      if (state.loseReply?.(url.pathname)) return reject(new Error('connection lost'));
      resolve({ ok: res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(text) });
    });
    req.on('error', reject); signal?.addEventListener('abort', () => req.destroy());
    if (body instanceof ReadableStream) Readable.fromWeb(body).pipe(req); else req.end(body);
  });
}

async function listen(engine, options) {
  const server = createServer(engine, { desktop: { resources: '.', token: 'test', ...options } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, close: () => { server.stopDesktop(); server.closeAllConnections(); server.close(); } };
}

const caller = (port, headers) => async (path, data) => {
  const response = await fetch(`http://127.0.0.1:${port()}${path}`, { method: data ? 'POST' : 'GET', headers: { ...headers, ...(data && { 'content-type': 'application/json' }) }, ...(data && { body: JSON.stringify(data) }) });
  return { status: response.status, body: await response.json() };
};

// A chat whose words contain "hold" runs until the test writes the file "release" beside the server's data.
const answering = (name, dir) => async ({ prompt, signal, workspace, readOnly }) => {
  const words = prompt.slice(-600);
  if (/Change the value/.test(prompt) && !readOnly) writeFileSync(join(workspace, 'value.txt'), 'changed there\n');
  for (; /\bhold\b/.test(words) && !signal.aborted && !existsSync(join(dir, 'release'));) await sleep(20);
  return signal.aborted ? { outcome: 'cancelled' } : { sessionId: `${name}-session`, outcome: 'completed', summary: `${name} answered` };
};

// The server is its own process, so a test can kill it mid-run and start it again on the same data.
export async function serverProcess(t, { repository = true, runs = 'home' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-server-')), state = { dir, port: null };
  if (repository) { state.repo = await temporaryRepository(); await git(state.repo.repo, ['remote', 'add', 'origin', remote]); }
  state.start = async () => {
    state.child = fork(process.env.DISPATCH_OTHER_VERSION ?? fileURLToPath(import.meta.url), [dir, state.repo?.repo ?? ''], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, DISPATCH_SERVER_DOUBLE: '1' } });
    [{ port: state.port }] = await once(state.child, 'message');
  };
  state.kill = async () => { const gone = once(state.child, 'exit'); state.child.kill('SIGKILL'); await gone; state.port = null; };
  state.release = () => writeFileSync(join(dir, 'release'), '');
  state.control = async data => (await caller(() => state.port, { authorization: operator })('/api/host/devices', data)).body;
  state.set = (key, value) => new Promise(resolve => { state.child.once('message', resolve); state.child.send({ key, value }); });
  state.tell = message => new Promise(resolve => { state.child.once('message', resolve); state.child.send(message); });
  state.runs = () => new Promise(resolve => { state.child.once('message', ({ runs }) => resolve(runs)); state.child.send({ list: true }); });
  t.after(async () => { if (state.port) await state.kill(); rmSync(dir, { recursive: true, force: true }); if (state.repo) rmSync(state.repo.dir, { recursive: true, force: true }); });
  await state.start();
  await state.set('devices.runs', runs);
  await state.set('devices.name', 'Shed');
  return state;
}

// Test files run side by side, so each process looks for free ports in a place of its own.
let firstPort = 10_000 + process.pid % 300 * 100;
export async function computer(t, server, name, options = {}) {
  const network = {}, setup = await liveFixture(t, { desktop: true, services: { connectors: [codeHost] }, project: { name: 'player' }, behavior: async ({ prompt, signal }) => { while (/\bhold and think\b/.test(prompt) && !network.release && !signal.aborted) await sleep(20); return { sessionId: `${name}-session`, outcome: 'completed', summary: `${name} answered` }; } });
  await git(setup.project.repositoryPath, ['remote', 'add', 'origin', remote]);
  const { server: http, port, close } = await listen(setup.engine, { sync: { send: sendTo(server, network), everyMs: 40, firstPort: firstPort += 60, ...options } });
  t.after(close);
  const call = caller(() => port, desktop), devices = async () => (await call('/api/workspace')).body.devices, shared = async () => (await call('/api/workspace')).body.shared;
  const until = async (check, what) => { for (let i = 0; i < 750; i++) { const value = await check(); if (value) return value; await sleep(40); } assert.fail(`${name}: ${what}\n${JSON.stringify({ devices: await devices(), shared: await shared() }, null, 1).slice(0, 4000)}`); };
  const join_ = async access => { const { code } = await server.control({ action: 'pair', access }); return call('/api/devices/join', { origin, name, code }); };
  const keep = async () => { const [device] = (await devices()).servers; http.devices.sync.begin({ origin, profile: device.profiles[0].id }); };
  const chat = id => devices().then(({ chats }) => chats.find(item => item.id === id));
  const send = (input, more) => call('/api/devices/chats', { origin, input, kind: 'answer', ...more }).then(({ body }) => body);
  const ask = async input => { const run = await setup.live.create({ input, kind: 'answer' }, { director: true }); await settle(setup.engine, run); return run; };
  return { ...setup, http, call, devices, shared, until, join: join_, keep, chat, send, ask, network, name };
}

// Computers that are open to each other at their own addresses, beside the server. One in "asleep" answers nobody.
export const addressOf = name => `https://${name.toLowerCase()}.example.test`;
export async function computers(t, names) {
  const server = await serverProcess(t), found = {}, asleep = new Set(), trouble = {}, moved = {}, at = name => moved[name] ?? addressOf(name);
  // "trouble" stands between the computers: it gets each call to a device, by name, and may lose, spoil or delay it.
  const send = (address, options) => {
    const name = names.find(item => at(item) === new URL(address).origin) ?? 'Shed', next = (more = options) => direct(address, more);
    return trouble[name] ? trouble[name](new URL(address).pathname.replace('/api/sync/', ''), next, options) : next();
  };
  const direct = async (address, options) => {
    const url = new URL(address), name = names.find(item => at(item) === url.origin), devices = found[name]?.http.devices;
    if (url.origin === origin) return sendTo(server)(address, options);
    if (asleep.has(name) || !devices?.door.access) throw Object.assign(new Error('closed'), { cause: { code: 'ECONNREFUSED' } });
    return sendTo({ port: devices.device.port }, { host: url.host })(address, options);
  };
  for (const name of names) {
    const item = found[name] = await computer(t, server, name, { send });
    item.moveTo = address => { moved[name] = address; };
    item.http.devices.device.update({ port: await freePort(firstPort += 60), name, runs: 'full' });
    assert.equal((await item.call('/api/devices/share', { on: true, address: addressOf(name) })).status, 200);
  }
  const connect = async (from, to, access = [home, 'read', 'run', 'manage']) => { const { body: { code } } = await found[to].call('/api/devices/manage', { action: 'pair', access }); assert.equal((await found[from].call('/api/devices/join', { origin: addressOf(to), name: from, code })).status, 200); };
  const open = async (from, to) => { const { origin: at, profiles: [{ id }] } = (await found[from].devices()).servers.find(item => item.origin === addressOf(to)); found[from].http.devices.sync.begin({ origin: at, profile: id }); await found[from].until(async () => (await found[from].shared()).synced, 'level'); };
  return { server, asleep, trouble, connect, open, ...found };
}

// Something this device can start, in a folder of its own, with a code host for its private repository.
async function addStarter(live, dir, behave) {
  const work = join(dir, 'work'), remote = join(dir, 'remote.git'), [player] = live.projects;
  mkdirSync(work); await git(dir, ['init', '--bare', '-b', 'main', remote]);
  live.registry.add(starterDouble({ behave: behave.kit })); live.registry.add(hostDouble({ remote, behave: behave.host }).connector);
  live.setGlobalConnector({ id: 'kit', enabled: true, actions: { start: true } }); live.setGlobalConnector({ id: 'codehost', actions: { make: true } });
  live.setConnector(player.id, { codehost: { enabled: true, actions: { push: true }, settings: { address: 'https://code.example', repository: 'me/other' } } });
  live.starters.setFolder('kit', work);
}

// Stands in for the terminal helper: it shows its last argument and everything typed into it.
const terminalHelper = `#!/usr/bin/env node
let text = process.argv.at(-1);
const frame = () => console.log(JSON.stringify({ spans: [[0, 0, text, null, null]], cursor: [0, text.length], rows: 28, cols: 100, scroll: 0 }));
frame();
require('node:readline').createInterface({ input: process.stdin }).on('line', line => { text += JSON.parse(line).input ?? ''; frame(); });
`;

async function serve(dir, repo) {
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'dispatch-terminal'), terminalHelper, { mode: 0o700 });
  const engine = new Engine({ dataDir: join(dir, 'data'), desktop: true }), live = new LiveService(engine, { adapter: workerDouble(answering('server', dir)), connectors: [codeHost, boardDouble()] });
  if (repo && !live.projects.length) await live.saveProject({ repositoryPath: repo, baseBranch: 'main', confirmed: true, validation: [unitCheck], name: 'player' });
  const { port, server } = await listen(engine, { origin, resources: dir }), behave = { kit: {}, host: {} };
  process.on('message', async message => {
    if (message.list) return process.send({ runs: engine.runs.map(({ id, status, access, afk, input, sessionId }) => ({ id, status, access, afk, input, sessionId })) });
    if (message.ask) { const run = await live.create({ input: message.ask, kind: 'answer', projectId: message.project ? live.projects[0].id : 'auto' }, { director: true, conversational: true }); return process.send({ id: run.id }); }
    if (message.show) { const run = engine.get(message.show); const { id } = await live.shown.keep(run, { html: message.html, caption: 'Pick one' }); return process.send({ id }); }
    if (message.terminal) return process.send({ id: server.devices.terminals.connection({ command: message.terminal, name: message.name }).id });
    if (message.handedOver) { const at = new Date().toISOString(); live.handoffs.items.push({ id: message.tab, chat: message.handedOver, runId: message.handedOver, at, sentAt: at, title: message.title, prompt: 'Fix it', where: 'cli', execution: { provider: 'claude' }, state: 'sent', sent: { tab: message.tab } }); engine.store.save(); return process.send({ handed: true }); }
    if (message.terminals) return process.send({ names: server.devices.terminals.list().map(({ name }) => name) });
    if (message.starter) { if (!live.registry.get('kit')) await addStarter(live, dir, behave); for (const part of ['kit', 'host']) Object.assign(behave[part], message.starter[part]); return process.send({ projects: live.projects.map(({ id, name, repositoryPath }) => ({ id, name, path: repositoryPath })) }); }
    if (message.rest) { await rest(live, live.projects.find(({ name }) => name === message.rest)); return process.send({ rested: true }); }
    if (message.panels) { live.setConnector(live.projects[0].id, { sample: { enabled: true } }); return process.send({ on: true }); }
    if (message.leftover) { const run = engine.get(message.leftover); Object.assign(run, { summary: `Built.\n\nDISPATCH_REMAINING:\n${message.items.map(item => `- ${item}`).join('\n')}`, remaining: { items: message.items } }); engine.store.save(); return process.send({ left: true }); }
    if (message.chats) return process.send({ chats: server.devices.servers.chats() });
    await live.settingsRegistry.set(message.key, message.value);
    process.send({ saved: true });
  });
  process.send({ port });
}

if (process.env.DISPATCH_SERVER_DOUBLE) await serve(process.argv[2], process.argv[3]);
