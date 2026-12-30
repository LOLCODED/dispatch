import { once } from 'node:events';
import { AppViews } from '../src/app-view.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { processAlive } from '../src/process-identity.mjs';
import { Jobs } from '../src/jobs/jobs.mjs';
import { lastLine, minutesLeft, progressIn, readable } from '../src/jobs/progress.mjs';
import { JobRunner } from '../src/jobs/runner.mjs';
import { jobTool } from '../src/jobs/tool.mjs';
import { finishBackground, observeBackground } from '../src/jobs/turn-tasks.mjs';
import { toolSet } from '../src/dispatch-tools.mjs';
import { liveFixture, settle } from './live-double.mjs';

async function setup(t, { access = 'full', allow = true } = {}) {
  let opened;
  t.after(async () => { for (const job of opened?.jobs.running ?? []) await opened.jobs.act(job.id, 'stop').catch(() => {}); opened?.jobs.close(); });
  const fixture = await liveFixture(t), { live, engine, project } = fixture, asked = [];
  live.jobs = new Jobs(live, { runner: new JobRunner(join(engine.dataDir, 'jobs'), { units: false }) });
  live.runAccess = () => access;
  live.sensitiveWrites.call = async (_, args) => { asked.push(args.input.command); return allow ? { behavior: 'allow' } : { behavior: 'deny', message: 'The operator said no.' }; };
  opened = live;
  live.jobs.connect();
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Copy the drive', kind: 'change' }));
  const start = (name, command, more = {}) => live.jobs.call(run, { action: 'start', name, command, cwd: engine.dataDir, ...more });
  const until = async (id, ...states) => { for (let tries = 0; tries < 100; tries++) { await live.jobs.tick(); const job = live.jobs.items.find(item => item.id === id); if (states.includes(job.state)) return job; await delay(30); } assert.fail(`Never ${states}: ${JSON.stringify(live.jobs.list())}`); };
  return { ...fixture, run, jobs: live.jobs, start, until, asked };
}

test('a job says how far it is, ends by itself, and keeps its log', async t => {
  const { run, jobs, start, until } = await setup(t), { id } = await start('Copy everything', 'echo one; echo "@progress 2/4 photos"; echo two');
  const job = await until(id, 'done');
  assert.deepEqual([job.exitCode, job.progress], [0, { done: 2, total: 4, text: 'photos' }]);
  assert.equal(jobs.log(id), 'one\ntwo');
  assert.match((await jobs.call(run, { action: 'read', id })).log, /two/);
  assert.ok(jobs.of(run.id).some(job => job.name && job.state)); assert.deepEqual(jobs.of('another-chat'), []);
  assert.equal(jobs.list()[0].command, undefined); assert.match(jobs.detail(id).command, /photos/);
});

test('a job that waits starts only when the first one worked, and trying again wakes what waited', async t => {
  const { engine, jobs, start, until } = await setup(t), flag = join(engine.dataDir, 'ready');
  const first = await start('Copy', `test -e "${flag}" || { echo "No space left"; exit 3; }`), second = await start('Check', 'echo fine', { after: first.id });
  assert.equal((await until(first.id, 'failed')).problem, 'No space left');
  assert.match((await until(second.id, 'skipped')).problem, /“Copy” did not finish/);
  await start('Make room', `touch "${flag}"`).then(({ id }) => until(id, 'done'));
  await jobs.act(first.id, 'retry');
  await until(first.id, 'done'); await until(second.id, 'done');
});

test('stopping a job ends everything it started', async t => {
  const { jobs, start, until } = await setup(t), { id } = await start('Wait', 'sleep 60 & echo $!; wait');
  let child = 0; while (!child) { await delay(20); child = Number(jobs.log(id)); }
  await jobs.act(id, 'stop');
  assert.equal((await until(id, 'stopped')).state, 'stopped');
  for (let tries = 0; processAlive(child) && tries < 100; tries++) await delay(20);
  assert.equal(processAlive(child), false);
  await assert.rejects(jobs.act(id, 'stop'), /already over/);
});

test('a job goes on without dispatch and is found again, and one that vanished is not called done', async t => {
  const { live, engine, jobs, start } = await setup(t), { id } = await start('Long', 'sleep 0.4; echo end');
  jobs.close();
  await delay(700);
  const again = new Jobs(live, { runner: new JobRunner(join(engine.dataDir, 'jobs'), { units: false }) });
  await again.tick(); assert.equal(again.items.find(job => job.id === id).state, 'done');
  engine.store.state.jobs.push({ id: 'gone', chat: 'x', name: 'Gone', state: 'running', startedAt: new Date(0).toISOString(), pid: 2 ** 22 + 5, pidStarted: '1' });
  await again.tick(); assert.equal(again.items.at(-1).state, 'lost');
});

test('without full access the owner is asked, and a no starts nothing', async t => {
  const yes = await setup(t, { access: 'ask' }); await yes.start('Say hello', 'echo hello'); assert.deepEqual(yes.asked, ['echo hello']);
  const no = await setup(t, { access: 'auto', allow: false });
  await assert.rejects(no.start('Say hello', 'echo hello'), /said no/); assert.equal(no.jobs.items.length, 0);
});

test('old jobs go with their logs, but never one that something waits for', async t => {
  const { jobs, engine, start, until } = await setup(t), { id } = await start('First', 'true'); await until(id, 'done');
  engine.store.state.jobs.push(...Array.from({ length: 200 }, (_, index) => ({ id: `old-${index}`, chat: 'x', name: 'Old', state: 'done' })));
  await start('Next', 'true');
  assert.equal(jobs.items.length, 200); assert.equal(existsSync(join(engine.dataDir, 'jobs', id)), false);
});

test('progress is read from what a command prints', () => {
  assert.deepEqual(progressIn('a\n@progress 21/24\nb'), { done: 21, total: 24 });
  assert.deepEqual(progressIn('x\r 10%\r 62% 4MB/s'), { done: 62, total: 100, percent: true });
  assert.equal(progressIn('@progress 5/4'), null); assert.equal(progressIn('no idea'), null);
  assert.deepEqual([lastLine('one\n@progress 1/2\n'), readable('a\n@progress 1/2\nb\n')], ['one', 'a\nb']);
  assert.equal(minutesLeft({ progress: { done: 3, total: 4 }, startedAt: new Date(0).toISOString() }, 180_000), 1);
});

test('an agent’s own background command is seen and ends with its turn', () => {
  const run = {}, see = (id, status) => observeBackground(run, { id, title: `Task ${id}`, status }, String);
  see('a', 'running'); see('a', 'completed'); see('b', 'running'); see('c', 'failed'); finishBackground(run);
  assert.deepEqual(run.background.map(task => [task.name, task.state]), [['Task a', 'completed'], ['Task b', 'stopped']]);
});

test('the job tool is offered only where it can be used', () => { assert.ok(toolSet({ job: true }).includes(jobTool)); assert.ok(!toolSet({}).includes(jobTool)); });

const later = { reason: 'The copy has to be there first.', steps: [{ name: 'Check the copy' }] };
async function parkedOn(t, commands) {
  const fixture = await setup(t), { live, run, start } = fixture, ids = []; live.parked.ready = true;
  for (const [name, command] of commands) ids.push((await start(name, command, ids.length ? { after: ids.at(-1) } : {})).id);
  live.parked.call(run, { ...later, after: [ids.at(-1)] });
  const plan = () => live.parked.items.at(-1), next = async () => { for (let tries = 0; tries < 100 && fixture.engine.runs.length < 2 && plan()?.state !== 'missed'; tries++) await delay(50); return fixture.engine.runs.length > 1 ? fixture.engine.runs[0] : null; };
  return { ...fixture, ids, plan, next, act: (action, more) => live.parked.act(plan().id, { action, ...more }) };
}

test('a chat goes on by itself the moment its background work ends, not at a guessed time', async t => {
  const { engine, plan, next, act } = await parkedOn(t, [['Copy', 'sleep 0.3'], ['Check', 'sleep 0.3']]);
  assert.deepEqual([plan().at, plan().state], [undefined, 'offered']); await act('park');
  assert.equal(engine.runs.length, 1);
  const run = await next(); assert.match(run.input, /Check the copy/); assert.match(run.input, /- Check: finished/); assert.doesNotMatch(run.input, /did not finish/);
  await settle(engine, run); assert.equal(engine.runs.length, 2);
});

test('failed work is looked into at once, and work the owner stopped starts nothing', async t => {
  const failed = await parkedOn(t, [['Copy', 'sleep 0.2; echo disk full; exit 1'], ['Check', 'true']]); await failed.act('park');
  const run = await failed.next(); assert.match(run.input, /- Check: skipped/); assert.match(run.input, /Look into what did not finish first/); await settle(failed.engine, run);
  const stopped = await parkedOn(t, [['Copy', 'sleep 30'], ['Check', 'true']]); await stopped.act('park'); await stopped.jobs.act(stopped.ids[0], 'stop');
  assert.equal(await stopped.next(), null); assert.deepEqual([stopped.plan().state, stopped.plan().stopped], ['missed', true]);
});

test('a guessed time is refused while jobs run, and the owner can still choose either', async t => {
  const { live, run, ids, plan, act } = await parkedOn(t, [['Copy', 'sleep 30']]), at = '2027-12-01T09:00';
  assert.throws(() => live.parked.call(run, { ...later, at }), error => error.message.includes(ids[0]) && /instead of guessing/.test(error.message));
  assert.throws(() => live.parked.call(run, { ...later, after: ['nope'] }), /no such job/);
  live.parked.call(run, { ...later, at, after: [] }); assert.ok(plan().at);
  await act('park', { after: ids }); assert.deepEqual([plan().at, plan().after], [undefined, ids]);
  await act('park', { at: new Date(Date.now() + 3_600_000).toISOString() }); assert.equal(plan().after, undefined);
});

test('accepting after the work has ended starts right away', async t => {
  const { engine, ids, until, act } = await parkedOn(t, [['Copy', 'sleep 0.2']]); await until(ids[0], 'done');
  const { runId } = await act('park'); assert.equal(engine.runs[0].id, runId); await settle(engine, engine.runs[0]);
});

test('a job that serves an app keeps its address, and only one on this computer', async t => {
  const { jobs, start } = await setup(t), { id } = await start('Shop', 'sleep 60', { url: 'http://0.0.0.0:5173' });
  assert.equal(jobs.app(id).url, 'http://localhost:5173/'); assert.equal(jobs.list().find(job => job.id === id).url, 'http://localhost:5173/');
  for (const url of ['https://example.com', 'file:///etc/passwd', 'http://localhost.example.com', 'http://me:secret@localhost', 'nonsense']) await assert.rejects(start('Shop', 'sleep 60', { url }), /address the app has/);
  assert.throws(() => jobs.app((jobs.items.push({ id: 'plain', state: 'running' }), 'plain')), /does not serve/); jobs.items.pop();
  await jobs.act(id, 'stop'); assert.throws(() => jobs.app(id), /not running/);
});

test('a job names what it finished, with a picture only it may point to, and may bring a page of its own', async t => {
  const { run, engine, jobs, start, until } = await setup(t);
  writeFileSync(join(engine.dataDir, 'cover one.png'), 'picture'); writeFileSync(join(engine.dataDir, 'secret.png'), 'no');
  const { id } = await start('Songs', 'for n in 1 2 3 4 5 6 7; do echo "@item Song $n | FLAC"; done; echo "@item Low Tide | cover one.png | 31 MB"; echo "@progress 8/9 songs"; echo done', { page: '<p id="count"></p>' });
  const job = await until(id, 'done');
  assert.equal(job.items.length, 5); assert.deepEqual(job.items[0], { title: 'Low Tide', note: '31 MB', picture: 'cover one.png' }); assert.deepEqual(job.items[1], { title: 'Song 7', note: 'FLAC' });
  assert.equal(jobs.detail(id).items.length, 8); assert.equal(jobs.log(id), 'done');
  assert.deepEqual(await jobs.picture(id, 'cover one.png').then(({ bytes, type }) => [String(bytes), type]), ['picture', 'image/png']);
  for (const path of ['secret.png', '../secret.png', '']) await assert.rejects(jobs.picture(id, path), /not there/);
  assert.match(jobs.page(id), /<p id="count">/);
  const before = jobs.items.find(item => item.id === id).page; await new Promise(done => setTimeout(done, 3));
  await jobs.call(run, { action: 'page', id, page: '<b>New</b>' });
  assert.match(jobs.page(id), /<b>New/); assert.ok(jobs.items.find(item => item.id === id).page > before);
  await assert.rejects(jobs.call(run, { action: 'page', id, page: ' ' }), /Give the page/);
  jobs.items.find(item => item.id === id).chat = 'another'; await assert.rejects(jobs.call(run, { action: 'page', id, page: '<b>x</b>' }), /another chat/);
  jobs.runner.forget(id); assert.throws(() => jobs.page(id), /no page/);
});

const whole = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40), Buffer.from([0xff, 0xd9])]);

test('a program that writes its picture is a screen: watched live, looked at by the agent, and handed what the operator does', async t => {
  const { live, engine, run, jobs, start } = await setup(t), source = join(engine.dataDir, 'whole.jpg'); writeFileSync(source, whole);
  const { id } = await start('Pixel emulator', `head -c 20 "${source}" > "$DISPATCH_SCREEN"; sleep 0.5; cp "${source}" "$DISPATCH_SCREEN"; tail -n +1 -f "$DISPATCH_TAPS"`, { screen: 'use' }), views = new AppViews(live, { linger: 0 });
  t.after(() => views.close());
  assert.match((await jobs.call(run, { action: 'read', id })).note, /no picture yet/);
  const { offered } = await views.watch(id), [frame] = await once(offered.stream, 'data');
  assert.ok(frame.subarray(4).equals(whole));
  const { content: [picture] } = await jobs.call(run, { action: 'read', id }); assert.deepEqual([picture.mimeType, picture.data], ['image/jpeg', whole.toString('base64')]);
  await views.control(id, { events: [{ type: 'down', x: 5, y: 9 }] });
  for (let tries = 0; !jobs.log(id).includes('"x":5') && tries < 100; tries++) await delay(20);
  assert.match(jobs.log(id), /\{"type":"down","x":5,"y":9,"button":"left"\}/);
  await assert.rejects(views.parts(id), /has no parts/); assert.equal(jobs.list()[0].screen, 'use'); offered.stream.destroy();
});

test('a screen that is only looked at gets nothing the operator does', async t => {
  const { live, engine, jobs, start } = await setup(t), source = join(engine.dataDir, 'whole.jpg'); writeFileSync(source, whole);
  const { id } = await start('Camera', `cp "${source}" "$DISPATCH_SCREEN"; sleep 60`, { screen: 'look' }), views = new AppViews(live, { linger: 0 }); t.after(() => views.close());
  const { offered } = await views.watch(id); await once(offered.stream, 'data'); await views.control(id, { events: [{ type: 'text', text: 'secret' }] });
  assert.equal(readFileSync(jobs.runner.screen(id).taps, 'utf8'), ''); offered.stream.destroy();
});

test('a window is shown only after the operator chose it, ends when it goes quiet, and stays in its chat', async t => {
  const { live, run, jobs } = await setup(t); run.status = 'implementing'; const asked = jobs.call(run, { action: 'window', name: 'Blender' }, { signal: new AbortController().signal });
  await delay(10); const request = run.interactions.at(-1); assert.match(request.questions[0].question, /May this chat see Blender/);
  assert.throws(() => jobs.windows.start(run.id, { requestId: 'other' }), /no longer asked/);
  const { id } = jobs.windows.start(run.id, { requestId: request.id }), told = await asked; assert.deepEqual([told.shown, told.id, request.window.state], [true, id, 'shown']);
  await assert.rejects(jobs.windows.frame(id, Buffer.from('<script>').toString('base64')), /not a picture/);
  await jobs.windows.frame(id, whole.toString('base64')); assert.equal((await jobs.call(run, { action: 'read', id })).content[0].type, 'image');
  await assert.rejects(jobs.call({ ...run, id: 'f'.repeat(36), previousRunId: null, shared: null }, { action: 'read', id }), /another chat/);
  jobs.windows.seen.set(id, Date.now() - 100_000); await jobs.tick(); assert.equal(jobs.items.find(job => job.id === id).state, 'stopped');
  await assert.rejects(jobs.windows.frame(id, whole.toString('base64')), /no longer shown/); await assert.rejects(jobs.act(id, 'retry'), /Choose the window again/);
  const again = jobs.call(run, { action: 'window', name: 'Blender' }, { signal: new AbortController().signal }); await delay(10); live.interactions.answer(run.id, { requestId: run.interactions.at(-1).id, answers: { window: 'Not now' } });
  assert.equal((await again).shown, false); run.status = 'ready';
});
