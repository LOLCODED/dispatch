import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { addressOf, computers, home, origin } from './device-double.mjs';

// What a real network does to devices that work together: it hangs, cuts answers short, repeats and lies.
const slow = { timeout: 60_000 };
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => { if (body instanceof Error) throw body; return body; } });
const cut = () => new SyntaxError('Unexpected end of JSON input');
const hangs = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
const send = async (from, to, input) => (await from.call('/api/devices/chats', { origin: addressOf(to), input, kind: 'answer' })).body;
const running = (device, id) => device.until(async () => (await device.chat(id))?.progress?.run, 'it runs');
const over = device => device.until(async () => !(await device.devices()).chats.length, 'nothing is left open');

test('a device that hangs never holds up the others', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac', 'Mini']);
  await connect('PC', 'Mac'); await connect('PC', 'Mini');
  trouble.Mini = (_, next, options) => hangs(options); await delay(200);
  const start = Date.now(), { id } = await send(PC, 'Mac', 'a quick question'); await PC.until(async () => (await PC.shared()).threads?.length || !(await PC.devices()).chats.length, 'the answer');
  assert.equal(Mac.engine.runs[0].id, id); assert.ok(Date.now() - start < 4000, `took ${Date.now() - start} ms`);
});

test('an answer that is cut short is asked for again and never taken for a no', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac']); let cuts = 0;
  await connect('PC', 'Mac');
  trouble.Mac = async (path, next) => { const answer = await next(); return path === 'run' && cuts++ < 3 ? reply(cut()) : answer; };
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  assert.ok(cuts > 3); assert.equal((await PC.chat(id)).state, 'sent'); assert.equal(Mac.engine.runs.length, 1);
  Mac.network.release = true; await over(PC);
});

test('a page of something else in between, or a busy device, does not end a chat', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac']); const spoiled = [reply(cut(), 404), reply(cut(), 403), reply({ error: 'Too many requests.' }, 429), reply(cut(), 502)];
  await connect('PC', 'Mac');
  trouble.Mac = (path, next) => ['run', 'runs'].includes(path) && spoiled.length ? spoiled.shift() : next();
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id); assert.equal(spoiled.length, 0);
  Mac.network.release = true; await over(PC); assert.equal(Mac.engine.runs.length, 1);
});

test('an answer that makes no sense is a problem of that device alone', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac', 'Mini']), rejected = [], note = error => rejected.push(error);
  await connect('PC', 'Mac'); await connect('PC', 'Mini'); process.on('unhandledRejection', note); t.after(() => process.off('unhandledRejection', note));
  for (const nonsense of [{}, { version: 6 }, { version: 6, me: {}, server: null }, [], 'yes']) { trouble.Mini = () => reply(nonsense); await delay(150); }
  assert.deepEqual(rejected, []); assert.ok((await PC.devices()).servers.find(({ name }) => name === 'Mini').problem);
  const { id } = await send(PC, 'Mac', 'still fine'); await PC.until(async () => !await PC.chat(id), 'the answer'); assert.equal(Mac.engine.runs.length, 1);
  delete trouble.Mini; await PC.until(async () => (await PC.devices()).servers.every(({ online, problem }) => online && !problem), 'both are well');
});

test('a chat its device no longer knows ends here instead of running forever', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac');
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  Mac.engine.store.db.exec('DELETE FROM host_runs');
  const failed = await PC.until(async () => { const chat = await PC.chat(id); return chat?.state === 'failed' && chat; }, 'it ends'); assert.match(failed.progress.blocked.message, /Mac no longer has this chat/);
});

test('words sent to a running chat arrive once, also when the answer is lost', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac']); let lost = 0;
  await connect('PC', 'Mac'); const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id);
  trouble.Mac = async (path, next) => { const answer = await next(); if (path === 'command' && lost++ < 1) throw new Error('connection lost'); return answer; };
  const { status } = await PC.call(`/api/devices/chats/${id}`, { action: 'message', input: 'Use the blue one' }); assert.equal(status, 200);
  assert.equal(Mac.engine.runs.filter(run => run.input.includes('blue one')).length, 1); assert.equal(lost, 2);
  Mac.network.release = true; await over(PC);
});

test('one record that cannot travel does not keep the others back', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac');
  PC.http.devices.sync.record('chat', 'too-big', { title: 'x'.repeat(130_000) }); const { id } = await PC.ask('a small question');
  await Mac.until(async () => (await Mac.shared()).threads?.some(item => item.turnIds.includes(id)), 'the small one arrives');
});

test('what was written while a clock was ahead travels once the clock is right', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac');
  const real = Date.now; Date.now = () => real() + 8 * 3_600_000; const { id } = await PC.ask('from the future'); await PC.http.devices.sync.collect(); Date.now = real;
  await Mac.until(async () => (await Mac.shared()).threads?.some(item => item.turnIds.includes(id)), 'it arrives'); await PC.until(async () => !(await PC.shared()).problem, 'the warning goes');
  assert.ok(Mac.http.devices.sync.records.get('turn', id).at <= Date.now() + 1000);
});

test('a keeper that went back to an older copy of its data gets everything again', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac');
  const { id } = await PC.ask('before the loss'); const has = (device, turn) => async () => (await device.shared()).threads?.some(item => item.turnIds.includes(turn));
  await Mac.until(has(Mac, id), 'the Mac has it');
  const { db } = Mac.engine.store; db.exec("DELETE FROM sync_records; UPDATE sqlite_sequence SET seq=0 WHERE name='sync_records'"); Mac.http.devices.sync.records.revision++;
  const { id: later } = await Mac.ask('after the loss');
  await PC.until(has(PC, later), 'the PC learns the new one'); await Mac.until(has(Mac, id), 'and gives back the old one');
});

test('what was sent just before a keeper went back to an older copy is sent again', slow, async t => {
  const { PC, Mac, connect, open, trouble } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac'); const { id: first } = await PC.ask('in the copy');
  const has = (device, turn) => async () => (await device.shared()).threads?.some(item => item.turnIds.includes(turn)), { sync } = PC.http.devices, position = () => sync.config.since; await Mac.until(has(Mac, first), 'the Mac has the first'); await PC.until(() => position() >= (sync.config.sent?.seq ?? Infinity), 'the PC read everything');
  trouble.Mac = async (path, next) => { if (path === 'changes') throw new Error('asleep'); return next(); };
  const before = position(), { id } = await PC.ask('sent, then asleep'); await Mac.until(has(Mac, id), 'the Mac has it'); assert.equal(position(), before);
  Mac.engine.store.db.prepare('DELETE FROM sync_records WHERE seq>=(SELECT seq FROM sync_records WHERE id=?)').run(id); Mac.http.devices.sync.records.revision++; assert.equal(await has(Mac, id)(), false); trouble.Mac = null;
  await Mac.until(has(Mac, id), 'it is sent again'); assert.equal(await has(Mac, first)(), true);
});

test('two profiles writing the list of devices at once lose none', slow, async t => {
  const { PC } = await computers(t, ['PC']), { path } = PC.http.devices.servers;
  const script = `import { Servers } from ${JSON.stringify(new URL('../src/devices/servers.mjs', import.meta.url).href)};
    const servers = Object.assign(Object.create(Servers.prototype), { path: process.argv[1] });
    for (let i = 0; i < 150; i++) servers.edit(list => [...list, { origin: 'https://' + process.argv[2] + i + '.example.test' }]);`;
  const writers = ['a', 'b', 'c'].map(name => spawn(process.execPath, ['--input-type=module', '-e', script, path, name], { stdio: ['ignore', 'inherit', 'inherit'] }));
  for (const [code] of await Promise.all(writers.map(child => once(child, 'exit')))) assert.equal(code, 0);
  assert.equal(PC.http.devices.servers.list().length, 450);
});

test('a chat sent during a round goes out at once, not with the next one', slow, async t => {
  const { PC, Mac, connect, trouble } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); const { servers } = PC.http.devices; servers.everyMs = 5000;
  let inside; trouble.Mac = async (path, next) => { const answer = await next(); if (path === 'runs' || path === 'hello') { inside?.(); await delay(300); } return answer; };
  await new Promise(resolve => { inside = resolve; servers.schedule(0); }); const start = Date.now(), { id } = await send(PC, 'Mac', 'hold and think');
  await Mac.until(() => Mac.engine.runs.some(run => run.id === id), 'it starts'); assert.ok(Date.now() - start < 1400, `took ${Date.now() - start} ms`);
  Mac.network.release = true; servers.everyMs = 40; servers.schedule(0); await over(PC);
});

test('a device connected again at another address goes on where it was, with what runs there and the profile it keeps', slow, async t => {
  const { PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac');
  const { id } = await send(PC, 'Mac', 'hold and think'); await running(PC, id); const [before] = PC.http.devices.servers.list();
  // The Mac was renamed in Tailscale: nothing answers at the old address any more.
  const moved = 'https://studio.example.test'; await Mac.call('/api/devices/share', { on: false }); await PC.until(async () => !(await PC.devices()).servers[0].online, 'the old address is off');
  Mac.moveTo(moved); assert.equal((await Mac.call('/api/devices/share', { on: true, address: moved })).status, 200);
  const { body: { code } } = await Mac.call('/api/devices/manage', { action: 'pair', access: [home, 'read', 'run'] });
  assert.equal((await PC.call('/api/devices/join', { origin: moved, name: 'PC', code })).status, 200);
  const { servers } = await PC.devices(); assert.deepEqual(servers.map(({ origin: at, access }) => [at, access]), [[moved, ['read', 'run']]]);
  assert.equal(PC.http.devices.servers.list()[0].id, before.id); assert.equal((await Mac.call('/api/devices/manage', { action: 'devices' })).body.length, 1);
  assert.equal((await PC.chat(id)).origin, moved); Mac.network.release = true; await over(PC);
  const { id: later } = await PC.ask('after the move'); await Mac.until(async () => (await Mac.shared()).threads?.some(item => item.turnIds.includes(later)), 'the profile goes on there');
});

test('a device without the older connection cannot take it over', slow, async t => {
  const { PC, Mac, Mini, connect } = await computers(t, ['PC', 'Mac', 'Mini']); await connect('PC', 'Mac'); await connect('Mini', 'Mac', ['read']);
  const { servers } = Mini.http.devices, remote = servers.remote(servers.find(addressOf('Mac')));
  for (const token of ['guess', '', null, { length: 1 }]) assert.equal((await remote.call('inherit', { token })).id, servers.list()[0].id);
  const { body } = await Mac.call('/api/devices/manage', { action: 'devices' }); assert.equal(body.length, 2); assert.deepEqual(body.find(({ name }) => name === 'Mini').access, ['read']);
});

test('a profile is level as soon as its keeper is back, not a minute later', slow, async t => {
  const { PC, Mac, connect, open, asleep } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await open('PC', 'Mac'); const { sync } = PC.http.devices;
  asleep.add('Mac'); await PC.until(() => sync.problem, 'it is missed'); sync.stop(); await sync.running; sync.stopped = false; sync.delay = 60_000; sync.schedule();
  const { id } = await PC.ask('while the Mac slept'); asleep.delete('Mac'); await Mac.until(() => Mac.http.devices.sync.records.get('turn', id), 'the Mac has it');
});

test('a device that comes back is noticed at once by the others, and so are they by a computer that slept', slow, async t => {
  const { PC, Mac, connect, asleep } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); await connect('Mac', 'PC'); const { servers } = PC.http.devices, at = addressOf('Mac');
  const away = async () => { asleep.add('Mac'); await PC.until(async () => !(await PC.devices()).servers[0].online, 'it is off'); servers.pace = () => 60_000; await PC.until(() => servers.rounds.get(at).delay === 60_000, 'it is asked rarely'); asleep.delete('Mac'); };
  await away(); await PC.until(async () => (await PC.devices()).servers[0].online, 'the Mac said hello'); delete servers.pace; servers.schedule(0);
  Mac.http.devices.servers.stop(); await away(); await delay(200); assert.equal((await PC.devices()).servers[0].online, false);
  servers.watchSleep(Date.now()); assert.equal((await PC.devices()).servers[0].online, false); servers.watchSleep(Date.now() + 60_000); await PC.until(async () => (await PC.devices()).servers[0].online, 'the PC woke up');
});

// The same faults every time for one seed, so a failure can be run again.
const dice = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
for (const seed of process.env.DISPATCH_SEEDS?.split(',').map(Number) ?? [1, 7, 42])
  test(`three devices on a terrible network end level, and every chat ran exactly once (${seed})`, slow, async t => {
    const { PC, Mac, Mini, connect, open, trouble } = await computers(t, ['PC', 'Mac', 'Mini']), all = [PC, Mac, Mini], roll = dice(seed), pick = list => list[Math.floor(roll() * list.length)];
    for (const [from, to] of [['PC', 'Mac'], ['Mini', 'Mac'], ['PC', 'Mini']]) await connect(from, to);
    await open('PC', 'Mac'); await open('Mini', 'Mac');
    const faults = [next => next(), next => next(), next => next(), () => { throw new Error('lost on the way there'); }, async next => { await next(); throw new Error('lost on the way back'); }, async next => { await next(); return reply(cut()); },
      async next => { await next(); return next(); }, async next => { await delay(roll() * 250); return next(); }, () => reply(cut(), 502), () => reply({ error: 'Slow down.' }, 429), () => { throw Object.assign(new Error('off'), { cause: { code: 'ECONNREFUSED' } }); }];
    for (const name of ['Mac', 'Mini']) trouble[name] = (_, next) => pick(faults)(next);
    const sent = [], asked = [];
    for (let i = 0; i < 24; i++) {
      const [from, to] = pick([[PC, 'Mac'], [Mini, 'Mac'], [PC, 'Mini']]);
      if (roll() < 0.6) sent.push({ to, id: (await send(from, to, `sent ${i}`)).id }); else asked.push((await pick(all).ask(`asked ${i}`)).id);
      await delay(roll() * 60);
    }
    await delay(1500); for (const name of ['Mac', 'Mini']) delete trouble[name];
    for (const device of [PC, Mini]) await over(device);
    const runs = all.flatMap(device => device.engine.runs.map(run => run.remote?.id ?? run.id)), want = [...sent.map(({ id }) => id), ...asked]; assert.deepEqual(runs.toSorted(), want.toSorted());
    const turns = async device => (await device.shared()).threads?.flatMap(({ turnIds }) => turnIds).sort() ?? [], every = all.flatMap(device => device.engine.runs.map(run => run.id)).sort();
    for (const device of [Mac, PC, Mini]) await device.until(async () => (await turns(device)).length === every.length, 'it has every turn');
    for (const device of [Mac, PC, Mini]) assert.deepEqual(await turns(device), every);
  });

test('a server that dies again and again in the middle of work loses no chat and starts none twice', slow, async t => {
  const { server, PC, Mac, connect, open } = await computers(t, ['PC', 'Mac']); await PC.join([home, 'run', 'manage']); await Mac.join([home, 'run', 'manage']); await connect('PC', 'Mac');
  const { id: profile } = (await PC.devices()).servers.find(({ name }) => name === 'Shed').profiles[0]; for (const device of [PC, Mac]) device.http.devices.sync.begin({ origin, profile });
  const sent = [], asked = [];
  for (let i = 0; i < 12; i++) {
    const from = i % 2 ? PC : Mac; sent.push({ from, id: (await from.send(`${i % 3 ? 'job' : 'hold the job'} ${i}`)).id }); asked.push((await from.ask(`own ${i}`)).id);
    if (i % 4 === 3) { await server.kill(); await delay(120); await server.start(); }
  }
  server.release();
  const ended = async ({ from, id }) => { const chat = await from.chat(id); return !chat || chat.state === 'failed' && chat.progress.blocked?.message; };
  for (const item of sent) await item.from.until(() => ended(item), 'every chat ends or says why');
  const runs = (await server.runs()).map(({ id }) => id); assert.equal(new Set(runs).size, runs.length);
  for (const device of [PC, Mac]) await device.until(async () => asked.every(id => device.http.devices.sync.records.get('turn', id)), 'both have what each wrote itself');
});
