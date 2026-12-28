import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AllChats } from '../src/devices/all-chats.mjs';
import { primaryId } from '../src/devices/catalog.mjs';
import { JobRunner } from '../src/jobs/runner.mjs';
import { Once } from '../src/once.mjs';
import { addressOf, computers, home } from './device-double.mjs';

const slow = { timeout: 60_000 }, signal = new AbortController().signal, hostOf = name => new URL(addressOf(name)).host;

// The PC asks from a chat of its own. Cards are answered by the test, as a person would.
async function setup(t, { access } = {}) {
  const found = await computers(t, ['PC', 'Mac']), { PC, Mac, connect } = found; await connect('PC', 'Mac', access);
  Mac.live.jobs.runner = new JobRunner(join(Mac.engine.dataDir, 'jobs'), { units: false }); Mac.live.runAccess = () => 'full';
  t.after(async () => { for (const job of Mac.live.jobs.running) await Mac.live.jobs.act(job.id, 'stop').catch(() => {}); });
  const run = { id: '77777777-7777-4777-8777-777777777777', mode: 'live', input: 'How is it going?', createdAt: '2026-01-01', status: 'implementing', provider: 'claude', events: [] };
  PC.live.runAccess = () => 'full'; PC.engine.get = (get => id => id === run.id ? run : get.call(PC.engine, id))(PC.engine.get); PC.live.steps = { append() {} };
  const offer = args => PC.live.steering.call(run, { reason: 'It would help.', ...args }, { signal });
  const card = async () => { await PC.until(() => PC.live.interactions.pending.has(run.id), 'the card is there'); return run.interactions.at(-1); };
  const click = async more => PC.call(`/api/runs/${run.id}/steer`, { requestId: (await card()).id, ...more });
  const say = async words => PC.live.interactions.answer(run.id, { requestId: (await card()).id, answers: { steer: words } });
  const refOf = id => `chat:${hostOf('Mac')}:${id}`, copy = async (chat, command, name = 'Copy the phone') => Mac.live.jobs.call(chat, { action: 'start', name, command, cwd: Mac.engine.dataDir });
  return { ...found, run, offer, card, click, say, refOf, copy };
}

test('one click tells a chat on another device something, and it happens once when the answer gets lost', slow, async t => {
  const { PC, Mac, trouble, offer, card, click, refOf } = await setup(t), chat = await Mac.ask('Copy the photos'), before = Mac.engine.runs.length, answer = offer({ action: 'message', ref: refOf(chat.id), text: 'Skip the videos.' }), { steer } = await card();
  assert.deepEqual([steer.device, steer.title, steer.working, steer.text], ['Mac', chat.title, false, 'Skip the videos.']); assert.equal(Mac.engine.runs.length, before, 'an offer changes nothing');
  let lost = 0;
  trouble.Mac = async (path, next, options) => { const result = await next(); if (options.method === 'POST' && path.startsWith('there/') && !lost++) throw new Error('connection lost'); return result; };
  assert.equal((await click({ text: 'Skip the videos and the screenshots.' })).status, 200);
  assert.deepEqual([(await answer).done, (await answer).sent], [true, 'Skip the videos and the screenshots.']); assert.equal(lost, 2);
  assert.equal(Mac.engine.runs.length, before + 1); assert.equal(Mac.engine.runs[0].input, 'Skip the videos and the screenshots.'); assert.equal(PC.engine.runs.length, 0);
});

test('a device that sleeps leaves the card as it was, and the next click works', slow, async t => {
  const { Mac, asleep, offer, card, click, refOf } = await setup(t), chat = await Mac.ask('Copy the photos'), answer = offer({ action: 'message', ref: refOf(chat.id), text: 'Go on.' }); await card();
  asleep.add('Mac'); assert.equal((await click()).status, 502); assert.equal((await card()).steer.state, 'waiting');
  asleep.delete('Mac'); assert.equal((await click()).status, 200); assert.equal((await answer).done, true);
});

test('a chat and its background job are stopped and tried again there, and nothing else is', slow, async t => {
  const { Mac, offer, card, click, say, refOf, copy } = await setup(t), chat = await Mac.ask('Copy the photos'), other = await Mac.ask('Something else'), ref = refOf(chat.id), job = await copy(chat, 'sleep 60'), foreign = await copy(other, 'sleep 60', 'Not yours');
  await assert.rejects(offer({ action: 'stop', ref }), /not working on anything/); await assert.rejects(offer({ action: 'stopJob', ref, job: foreign.id }), /id of one of its/); await assert.rejects(offer({ action: 'retryJob', ref, job: job.id }), /still going/);
  const stateOf = id => Mac.live.jobs.items.find(item => item.id === id).state;
  let answer = offer({ action: 'stopJob', ref, job: job.id }); await say('Not now'); assert.equal((await answer).done, false); assert.equal(stateOf(job.id), 'running');
  answer = offer({ action: 'stopJob', ref, job: job.id }); await say('Stop the job'); assert.equal((await answer).done, true); assert.deepEqual([stateOf(job.id), stateOf(foreign.id)], ['stopped', 'running']);
  answer = offer({ action: 'retryJob', ref, job: job.id }); await click(); await answer; assert.equal(stateOf(job.id), 'running');
  const busy = await Mac.live.create({ input: 'hold and think', kind: 'answer' }, { director: true }); await Mac.until(() => busy.status !== 'queued', 'it works');
  answer = offer({ action: 'stop', ref: refOf(busy.id) }); assert.equal((await card()).steer.working, true); await click(); await answer; await Mac.until(() => busy.status === 'cancelled', 'it stopped');
});

test('a device that only lets this one read is not changed, by an offer or by a request made up for it', slow, async t => {
  const { PC, Mac, offer, refOf } = await setup(t, { access: [home, 'read', 'run'] }), chat = await Mac.ask('Copy the photos'), before = Mac.engine.runs.length;
  await assert.rejects(offer({ action: 'message', ref: refOf(chat.id), text: 'Go on.' }), /read its chats, not change them/);
  await assert.rejects(PC.http.devices.servers.steer(addressOf('Mac'), chat.id, { key: home, action: 'message', text: 'Go on.' }), /not been allowed/); assert.equal(Mac.engine.runs.length, before);
  await assert.rejects(offer({ action: 'message', ref: refOf(chat.id), text: 'a\u202eb' }), /not change them|do not show/);
});

test('a chat of a shared profile is asked where it runs, with its jobs, and devices never ask each other in circles', slow, async t => {
  const { PC, Mac, run, connect, open, refOf, copy, asleep } = await setup(t); await connect('Mac', 'PC'); await open('PC', 'Mac');
  const chat = await Mac.ask('Copy the photos'); await PC.until(() => PC.http.devices.sync.records.get('turn', chat.id), 'the PC has the chat too'); await copy(chat, 'echo "@progress 3/4 photos"; sleep 60'); await delay(1800);
  const { found } = await PC.live.chatReader.find(run, 'photos'), mine = found.filter(item => item.ref.endsWith(chat.id)); assert.equal(mine.length, 1);
  const read = await PC.live.chatReader.read(run, { ref: mine[0].ref }); assert.deepEqual([read.jobs[0].name, read.jobs[0].progress.done, read.state], ['Copy the phone', 3, 'Ready for review']);
  assert.equal((await PC.live.chatReader.open(mine[0].ref)).ref, refOf(chat.id));
  asleep.add('Mac'); await PC.until(async () => !(await PC.devices()).servers[0].online, 'the Mac is off'); assert.equal((await PC.live.chatReader.read(run, { ref: `chat:${chat.id}` })).jobs, undefined);
  const both = { action: 'read', ref: 'chat:00000000-0000-4000-8000-0000000000ff' }; await assert.rejects(PC.live.chatReader.call(run, both));
});

test('work on another device is watched until it ends there, also while that device sleeps', slow, async t => {
  const { PC, Mac, asleep, refOf, copy } = await setup(t), asking = await PC.ask('Tell me when it is done'), chat = await Mac.ask('Copy the photos'), ref = refOf(chat.id), jobs = PC.live.jobs, flag = join(Mac.engine.dataDir, 'go');
  const there = await copy(chat, `echo "@progress 1/4"; while [ ! -e "${flag}" ]; do sleep 0.1; done; echo "@progress 4/4"`); await delay(1800);
  const watch = args => jobs.call(asking, { action: 'watch', ref, ...args }), { id } = await watch({ job: there.id }), item = () => jobs.items.find(job => job.id === id), look = async () => { jobs.looks.clear(); await jobs.tick(); await delay(60); };
  assert.deepEqual([item().state, item().name, item().progress.done], ['running', 'Copy the phone', 1]); assert.equal((await watch({ job: there.id })).id, id, 'the same work is watched once');
  assert.equal(jobs.list()[0].watches, 'Mac'); assert.equal(PC.live.parked.call(asking, { asked: true, reason: 'It is copying.', after: [id], steps: [{ name: 'Check the files' }] }).offered, true);
  asleep.add('Mac'); await PC.until(async () => { await look(); return /does not answer/.test(item().problem); }, 'it says that the Mac is off'); assert.equal(item().state, 'running');
  asleep.delete('Mac'); writeFileSync(flag, ''); await PC.until(async () => { await look(); return item().state === 'done'; }, 'it ends here too'); assert.equal(item().problem, undefined);
  await assert.rejects(watch({ job: there.id }), /already ended: done/); await assert.rejects(watch({}), /already ended: done/);
});

test('the same key does the work once, and what failed can be tried again', async () => {
  const once = new Once(2); let count = 0; const work = async () => { count++; if (count === 1) throw new Error('no'); return count; };
  await assert.rejects(once.do('a', work)); assert.deepEqual(await Promise.all([once.do('a', work), once.do('a', work)]), [2, 2]); await once.do('b', work); await once.do('c', work); assert.equal(await once.do('a', work), 5);
});

test('a profile that runs a chat comes before one that only keeps a copy of it', async () => {
  const told = { copy: { title: 'A copy', messages: [] }, live: { title: 'The chat', state: 'Implementing', messages: [] } }, sent = [];
  const chats = new AllChats({ kept: () => [{ id: primaryId, name: 'Personal' }], own: () => ({ told: async () => told.copy }), folder: () => '', device: {}, steer: (...args) => sent.push(args) }), url = id => new URL(`https://a.test/api/conversations${id}`);
  await chats.change(url(`/${home}`), { action: 'stop' }); assert.deepEqual(sent[0], [primaryId, home, { action: 'stop' }]);
  await assert.rejects(chats.change(url(`/cli/${home}`), {}), { status: 409 }); await assert.rejects(chats.change(url(''), {}), { status: 409 });
  const both = new AllChats({ kept: () => [{ id: primaryId, name: 'Personal' }, { id: primaryId, name: 'Work' }], own: () => ({ told: async () => told[both.asked = both.asked ? 'live' : 'copy'] }), folder: () => '', device: {}, steer() {} });
  assert.deepEqual([(await both.told(home)).title, both.asked], ['The chat', 'live']);
});
