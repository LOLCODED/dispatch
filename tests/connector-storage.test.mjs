import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reviewStorage } from '../src/connectors/check.mjs';
import { validateConnector } from '../src/connectors/contract.mjs';
import { ConnectorStorage, driveOf, readStorage } from '../src/connectors/storage.mjs';
import { Storage } from '../src/storage.mjs';
import { diskIsLow } from '../src/storage-plan.mjs';
import { liveFixture, settle } from './live-double.mjs';
import { recorderDouble } from './storage-double.mjs';

async function fixture(t, behave = {}) {
  const made = await liveFixture(t, { services: { connectors: [] } }), double = recorderDouble({ path: made.dir, behave });
  made.live.registry.add(double.connector);
  made.live.setGlobalConnector({ id: 'recorder', enabled: true, actions: { free: true } });
  return { ...made, ...double, kept: new ConnectorStorage(made.live) };
}
const clips = { connector: 'recorder', item: 'harbour', option: 'clips', confirmed: true };

test('a connector’s storage is listed largest first, and only what was listed can be deleted once', async t => {
  const { kept, calls, total } = await fixture(t);
  assert.deepEqual(kept.sources(), [{ id: 'recorder', name: 'Field Recorder', icon: null, remove: { action: 'free', label: 'Delete recordings', permitted: true } }]);
  await assert.rejects(kept.remove(clips), /out of date/);
  const listed = await kept.list('recorder');
  assert.deepEqual(listed.items.map(({ id }) => id), ['harbour', 'forest', 'kitchen']); assert.equal(listed.bytes, total()); assert.equal(listed.drive.separate, false);
  await assert.rejects(kept.remove({ ...clips, confirmed: undefined }), /Confirm/);
  await assert.rejects(kept.remove({ ...clips, item: '/etc' }), /out of date/); await assert.rejects(kept.remove({ ...clips, option: 'everything' }), /out of date/);
  await assert.rejects(kept.remove({ ...clips, item: 'forest' }), /recording now/);
  assert.deepEqual(calls, [['list']]);
  assert.deepEqual(await kept.remove(clips), { item: 'Harbour at night', option: 'Clips', bytes: 3.2e9, finished: true });
  assert.deepEqual(calls.at(-1), ['remove', 'harbour', 'clips']);
  await assert.rejects(kept.remove(clips), /out of date/);
});

test('switches decide what is listed and what can be deleted', async t => {
  const { live, kept, calls } = await fixture(t);
  live.setGlobalConnector({ id: 'recorder', actions: { free: false } });
  assert.equal(kept.sources()[0].remove.permitted, false);
  await kept.list('recorder'); await assert.rejects(kept.remove(clips), error => error.status >= 400 && /switched off/.test(error.message));
  assert.deepEqual(calls, [['list']]);
  live.setGlobalConnector({ id: 'recorder', actions: { look: false } });
  assert.deepEqual(kept.sources(), []); await assert.rejects(kept.list('recorder'), error => error.status === 404);
  live.setGlobalConnector({ id: 'recorder', enabled: false, actions: { look: true } });
  assert.deepEqual(kept.sources(), []);
});

test('failures are readable, two requests share one measurement, and an unfinished delete says so', async t => {
  let ready; const behave = { wait: new Promise(resolve => { ready = resolve; }), finished: false }, { kept, calls } = await fixture(t, behave);
  const both = [kept.list('recorder'), kept.list('recorder')]; ready(); await Promise.all(both);
  assert.equal(calls.length, 1); assert.equal((await kept.remove(clips)).finished, false);
  behave.fails = 'The recorder is not plugged in.';
  await assert.rejects(kept.list('recorder'), { message: 'The recorder is not plugged in.' });
  delete behave.fails; behave.answer = { items: [{ id: 'a' }] };
  await assert.rejects(kept.list('recorder'), /Field Recorder reported its storage in a way dispatch cannot read: an item needs/);
  delete behave.answer; await kept.list('recorder'); behave.refuses = 'The album is open.';
  await assert.rejects(kept.remove(clips), /The album is open\./); await assert.rejects(kept.remove(clips), /The album is open\./);
});

test('an answer is checked and capped', () => {
  const item = (id, bytes, extra) => ({ id, name: id, bytes, ...extra }), option = { id: 'a', label: 'A', bytes: 1 };
  const many = readStorage({ items: Array.from({ length: 250 }, (_, n) => item(`i${n}`, n)) });
  assert.deepEqual([many.items.length, many.hidden, many.items[0].id, many.bytes], [200, 50, 'i249', 31125]);
  assert.equal(readStorage({ items: [item('a', 1, { detail: 'x'.repeat(900) })] }).items[0].detail.length, 200);
  for (const answer of [null, {}, { items: {} }, { items: [], path: 'here' }, { items: [item('a', -1)] }, { items: [item('a', '5')] }, { items: [item('a', 1), item('a', 2)] }, { items: [item('a', 1, { options: [option, option] })] }, { items: [item('a', 1, { options: Array(7).fill(option) })] }, { items: [item('a', 1, { options: {} })] }]) assert.throws(() => readStorage(answer), JSON.stringify(answer));
});

test('a list that is still measuring says so, and what is not measured yet cannot be deleted', async t => {
  const behave = { answer: { items: [{ id: 'harbour', name: 'Harbour', bytes: 5, measuring: true, options: [{ id: 'clips', label: 'Clips', bytes: 5 }] }, { id: 'forest', name: 'Forest', bytes: 9 }] } }, { kept } = await fixture(t, behave);
  const early = await kept.list('recorder');
  assert.equal(early.measuring, true); assert.deepEqual(early.items.map(({ id, measuring, options }) => [id, measuring, options.length]), [['forest', undefined, 0], ['harbour', true, 0]]);
  await assert.rejects(kept.remove(clips), /out of date/);
  assert.equal(readStorage({ items: [], measuring: true }).measuring, true); assert.equal(readStorage({ items: [] }).measuring, false);
  assert.throws(() => readStorage({ items: [], measuring: 'yes' }), /measuring must be/);
  delete behave.answer; assert.equal((await kept.list('recorder')).measuring, false); assert.equal((await kept.remove(clips)).finished, true);
});

test('storage hooks need a read action, and a write action no agent can use', () => {
  const list = { label: 'Look', access: 'read', hooks: { 'storage.list': () => {} } }, remove = { label: 'Free', access: 'write', hooks: { 'storage.remove': () => {} } };
  const make = actions => validateConnector({ id: 'acme', name: 'Acme', actions });
  const tools = { wipe: { description: 'Wipe.', inputSchema: { type: 'object' }, run: () => {} } };
  assert.ok(make({ list, remove })); assert.ok(make({ list }));
  assert.throws(() => make({ remove }), /needs storage\.list/); assert.throws(() => make({ list: { ...list, access: 'write' } }), /read action/);
  assert.throws(() => make({ list, remove: { ...remove, access: 'read' } }), /write action of its own/); assert.throws(() => make({ list, remove: { ...remove, tools } }), /without tools/);
});

test('the connector check wants a storage list that answers, or says why it cannot', async () => {
  const found = async list => (await reviewStorage({ actions: { look: { hooks: { 'storage.list': list } } } }, 200)).map(({ message }) => message).join();
  assert.equal(await found(async () => ({ items: [] })), ''); assert.equal(await found(async () => { throw new Error('Install Acme.'); }), '');
  assert.match(await found(async () => { throw new Error(''); }), /without saying why/); assert.match(await found(async () => ({ things: [] })), /needs an items list/);
  assert.deepEqual(await reviewStorage({ actions: {} }), []);
});

test('free space names its drive, and a disk is low by share or by size', async t => {
  const { dir } = await liveFixture(t);
  assert.equal(await driveOf(null, dir), null); assert.deepEqual(await driveOf(join(dir, 'gone'), dir), { path: join(dir, 'gone'), freeBytes: null, separate: true });
  const low = (freeBytes, totalBytes) => diskIsLow({ freeBytes, totalBytes });
  assert.deepEqual([low(2e9, 25e9), low(6e9, 25e9), low(19e9, 2e12), low(21e9, 2e12)], [true, false, true, false]);
});

test('deleting a task removes links in its worktree, never what they lead to', async t => {
  const { live, engine, project, dir } = await liveFixture(t), storage = new Storage(live), outside = join(dir, 'drive');
  const run = await live.create({ projectId: project.id, input: 'Change the value' }); await settle(engine, run);
  mkdirSync(outside); writeFileSync(join(outside, 'clip.txt'), 'keep'); mkdirSync(join(run.workspace, 'kept'));
  symlinkSync(outside, join(run.workspace, 'kept', 'recordings'), 'dir');
  await storage.deleteTask(run.id);
  assert.ok(!existsSync(run.workspace)); assert.ok(existsSync(join(outside, 'clip.txt')));
});
