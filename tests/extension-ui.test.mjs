import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateConnector } from '../src/connectors/contract.mjs';
import { ExtensionUI } from '../src/extension-ui.mjs';
import { mediaChunk, readMedia } from '../src/run-media.mjs';
import { Store } from '../src/store.mjs';
import { liveFixture, settle } from './live-double.mjs';
import { boardDouble } from './extension-double.mjs';

test('extension scope and consent are checked per operation, including after the view loaded', async t => {
  const connector = boardDouble(), { live, project } = await liveFixture(t, { services: { connectors: [connector] } });
  const ui = new ExtensionUI(live);
  assert.deepEqual(ui.catalog(), []);
  const scope = { projectId: project.id };
  await assert.rejects(ui.request('sample', 'board', { ...scope, kind: 'context' }), { status: 403 });
  live.setConnector(project.id, { sample: { enabled: true } });
  assert.deepEqual(await ui.request('sample', 'board', { ...scope, kind: 'context' }), { actions: ['read'] });
  await assert.rejects(ui.request('sample', 'board', { ...scope, kind: 'action', action: 'state', operation: 'move' }), { status: 409 });
  live.setConnector(project.id, { sample: { actions: { state: true } } });
  const change = { kind: 'action', action: 'state', operation: 'move', args: { destination: 'Active' } };
  assert.equal(await ui.request('sample', 'board', { ...scope, ...change }), 'Active');
  const run = live.newRun(project, { tracker: 'sample', id: '701', title: 'Example' }, 'Example');
  live.engine.runs.push(run);
  await assert.rejects(ui.request('sample', 'tile', { runId: run.id, ...change }), { status: 404 });
  await assert.rejects(ui.request('sample', 'tile', { ...scope, runId: run.id, kind: 'context' }), { status: 400 });
  live.setConnector(project.id, { sample: { enabled: false } });
  await assert.rejects(ui.request('sample', 'board', { ...scope, ...change }), { status: 403 });
});

test('a run tile gets the workspace its run and follow-ups share, and null once it is gone', async t => {
  const connector = boardDouble(), { live, engine, project } = await liveFixture(t, { services: { connectors: [connector] } });
  live.setConnector(project.id, { sample: { enabled: true } });
  const ui = new ExtensionUI(live), place = runId => ui.request('sample', 'tile', { runId, kind: 'action', action: 'read', operation: 'place' });
  const waiting = live.newRun(project, { id: '1', title: 'Waiting' }, 'Waiting');
  engine.runs.push(waiting);
  assert.deepEqual(await place(waiting.id), { workspace: null });
  const first = await settle(engine, await live.create({ projectId: project.id, input: 'Change the value' }));
  assert.deepEqual(await place(first.id), { workspace: first.workspace });
  const next = await settle(engine, await live.followup(first.id, { input: 'And again' }));
  assert.notEqual(next.id, first.id);
  assert.deepEqual(await place(next.id), { workspace: first.workspace });
  assert.equal((await ui.request('sample', 'tile', { runId: first.id, kind: 'context' })).reference, false);
  assert.equal((await ui.request('sample', 'tile', { runId: next.id, kind: 'context' })).reference, true);
  rmSync(first.workspace, { recursive: true }); assert.deepEqual(await place(next.id), { workspace: null });
  mkdirSync(first.workspace); next.worktreeRemovedAt = new Date().toISOString();
  assert.deepEqual(await place(next.id), { workspace: null });
});

test('a run tile reads media in parts, only from inside its own run folder', async t => {
  const connector = boardDouble(), { live, engine, project } = await liveFixture(t, { services: { connectors: [connector] } });
  live.setConnector(project.id, { sample: { enabled: true } });
  const ui = new ExtensionUI(live), run = await settle(engine, await live.create({ projectId: project.id, input: 'Change the value' })), outside = mkdtempSync(join(tmpdir(), 'dispatch-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const read = (args, part) => ui.media('sample', 'tile', { runId: run.id, kind: 'media', action: 'read', operation: 'media', args, ...part });
  writeFileSync(join(run.workspace, 'clip.mp4'), '0123456789');
  const part = await read({ file: 'clip.mp4' }, { start: 2, end: 6 });
  assert.deepEqual([String(part.bytes), part.type, part.start, part.size], ['2345', 'video/mp4', 2, 10]);
  assert.equal(String((await read({ file: join(run.workspace, 'clip.mp4') }, { start: 10 })).bytes), '');
  await assert.rejects(read({ file: 'clip.mp4' }, { start: 11 }), { status: 416 });
  await assert.rejects(read({ file: 'clip.mp4' }, { start: 4, end: 4 }), { status: 400 });
  await assert.rejects(read({ file: 'clip.mp4', type: 'text/html' }), { status: 502 });
  writeFileSync(join(outside, 'secret.mp4'), 'secret'); symlinkSync(join(outside, 'secret.mp4'), join(run.workspace, 'link.mp4'));
  for (const file of ['link.mp4', '../clip.mp4', join(outside, 'secret.mp4'), 'missing.mp4', '.']) await assert.rejects(read({ file }), { status: 404 }, file);
  assert.equal(String((await read({ file: 'secret.mp4', root: outside })).bytes), 'secret');
  for (const [file, root, status] of [['../secret.mp4', outside, 404], [join(run.workspace, 'clip.mp4'), outside, 404], ['secret.mp4', 'relative', 502]]) await assert.rejects(read({ file, root }), { status }, file);
  live.setConnector(project.id, { sample: { enabled: false } });
  await assert.rejects(read({ file: 'clip.mp4' }), { status: 403 });
  await assert.rejects(readMedia(null, { file: 'clip.mp4', type: 'video/mp4' }), { status: 404 });
  writeFileSync(join(outside, 'long.mp4'), Buffer.alloc(mediaChunk + 5));
  assert.equal((await readMedia(outside, { file: 'long.mp4', type: 'video/mp4' })).bytes.length, mediaChunk);
});

test('a tile can bring its own icon, and otherwise uses its connector’s', async t => {
  const connector = boardDouble(), { live, project } = await liveFixture(t, { services: { connectors: [connector] } });
  live.setConnector(project.id, { sample: { enabled: true } });
  connector.icon = 'M0 0h1';
  assert.deepEqual(new ExtensionUI(live).catalog().map(({ id, icon }) => [id, icon]), [['board', 'M0 0h1'], ['tile', 'M4 4h16v16H4z']]);
  connector.ui.tile.icon = '<svg onload=alert(1)>';
  assert.throws(() => validateConnector(connector), /icon of SVG path data/);
});

test('intake coalesces simultaneous submissions and persists a retryable link before work starts', async t => {
  const connector = boardDouble(), { live, project } = await liveFixture(t, { services: { connectors: [connector] } });
  live.engine.hold();
  live.setConnector(project.id, { sample: { enabled: true } });
  const ui = new ExtensionUI(live), submit = { kind: 'intake', projectId: project.id, ticket: 'https://board.example/demo/issues/701' };
  await assert.rejects(ui.request('sample', 'board', { ...submit, ticket: 'https://invalid.example/issue' }), { status: 400 });
  const submissions = await Promise.all([ui.request('sample', 'board', submit), ui.request('sample', 'board', submit)]);
  assert.equal(submissions[0].runId, submissions[1].runId);
  const persisted = new Store(live.engine.dataDir).state.runs;
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, submissions[0].runId);
  assert.equal(persisted[0].status, 'queued');
  assert.deepEqual(await new ExtensionUI(live).request('sample', 'board', submit), submissions[0]);
});

test('desktop board sends one repository-free task even with concurrent requests and no saved repositories', async t => {
  const connector = boardDouble();
  connector.actions.read.hooks['workflow.scan'] = async () => [];
  const { live, engine } = await liveFixture(t, { desktop: true, services: { connectors: [connector] } });
  live.projects.splice(0);
  engine.hold();
  live.connectors.setGlobal('sample', { enabled: true, actions: { state: true } });
  const ui = new ExtensionUI(live);
  const [connection] = ui.catalog().find(view => view.id === 'board').projects;
  assert.match(connection.id, /^queue-/);
  const scope = { projectId: connection.id };
  assert.deepEqual(await ui.request('sample', 'board', { ...scope, kind: 'context' }), { actions: ['read'] });
  const submit = () => ui.request('sample', 'board', { ...scope, kind: 'intake', ticket: 'https://board.example/demo/issues/701' });
  const first = await Promise.all([submit(), submit()]);
  assert.deepEqual(first[0], first[1]);
  assert.deepEqual(first[0], await submit());
  assert.equal(engine.runs.length, 1);
  assert.equal(engine.runs[0].projectId, null);
  assert.equal(engine.runs[0].kind, 'answer');
  assert.equal(engine.runs[0].localOnly, true);
});
