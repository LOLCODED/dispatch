import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { ExtensionUI } from '../src/extension-ui.mjs';
import { RunStreams } from '../src/run-stream.mjs';
import { boardDouble } from './extension-double.mjs';
import { liveFixture, settle } from './live-double.mjs';

const endless = () => new Readable({ read() { setTimeout(() => this.push('tick'), 5); } });

async function serving(t, streams, answer) {
  const server = createServer((req, res) => { answer().then(({ offered, allowed }) => streams.send(res, offered, allowed)).catch(error => { res.writeHead(error.status ?? 500); res.end(error.message); }); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/`;
}

test('a live stream passes bytes on at once and ends with its viewer', async t => {
  const clients = new Set(), streams = new RunStreams({ clients }), stream = endless();
  const url = await serving(t, streams, async () => ({ offered: { stream, type: 'video/mp4' }, allowed() {} })), stop = new AbortController();
  const reply = await fetch(url, { signal: stop.signal }), reader = reply.body.getReader();
  assert.equal(reply.headers.get('x-media-type'), 'video/mp4');
  assert.match(new TextDecoder().decode((await reader.read()).value), /^tick/);
  assert.equal(clients.size, 1);
  stop.abort(); await once(stream, 'close').catch(() => {});
  assert.equal(stream.destroyed, true);
  while (streams.open.size) await new Promise(done => setTimeout(done, 5));
  assert.equal(clients.size, 0);
});

test('a stream ends when it is no longer allowed, and only so many run at once', async t => {
  const streams = new RunStreams({ clients: new Set(), checkMs: 20, total: 1 }); let on = true;
  const url = await serving(t, streams, async () => ({ offered: { stream: endless(), type: 'video/mp4' }, allowed() { if (!on) throw new Error('off'); } }));
  const first = await fetch(url); assert.equal((await fetch(url)).status, 429);
  on = false;
  await assert.rejects(first.text());
  while (streams.open.size) await new Promise(done => setTimeout(done, 5));
  await assert.rejects(streams.send({}, { stream: 'text', type: 'video/mp4' }), { status: 502 });
});

test('a run tile opens a stream only for its own run and while its connector is on', async t => {
  const connector = boardDouble(), { live, engine, project } = await liveFixture(t, { services: { connectors: [connector] } });
  live.setConnector(project.id, { sample: { enabled: true } });
  const ui = new ExtensionUI(live), run = await settle(engine, await live.create({ projectId: project.id, input: 'Change the value' })), open = scope => ui.stream('sample', 'tile', { ...scope, kind: 'stream', action: 'read', operation: 'ticks' });
  const { offered, allowed } = await open({ runId: run.id });
  t.after(() => offered.stream.destroy());
  allowed();
  await assert.rejects(ui.stream('sample', 'board', { projectId: project.id, kind: 'stream', action: 'read', operation: 'ticks' }));
  live.setConnector(project.id, { sample: { enabled: false } });
  assert.throws(allowed);
  await assert.rejects(open({ runId: run.id }), { status: 403 });
});
