import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AppViews } from '../src/app-view.mjs';
import { BrowserSession } from '../src/browser-session.mjs';
import { InputError } from '../src/engine.mjs';

const page = '<body style="margin:0"><button style="position:fixed;left:10px;top:10px;width:120px;height:40px" onclick="this.textContent=`Clicked`">Filter</button><script>onresize=()=>document.title=innerWidth</script>';

async function setup(t, options) {
  const folder = mkdtempSync(join(tmpdir(), 'dispatch-app-view-')), server = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(page); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const job = { id: 'shop', name: 'Shop', state: 'running', url: `http://127.0.0.1:${server.address().port}/` }, sessions = [];
  const jobs = { get running() { return job.state === 'running' ? [job] : []; }, app: () => { if (job.state !== 'running') throw new InputError('This app is not running.', 409); return job; } };
  const views = new AppViews({ profileRoot: folder, jobs, browserSession: () => { const session = new BrowserSession(); sessions.push(session); return session; } }, options);
  t.after(async () => { await views.close(); server.closeAllConnections(); server.close(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });
  return { views, job, sessions, folder, server };
}
const picture = stream => new Promise(done => stream.once('data', done));

test('the owner uses an app a job serves, at the size of their screen, and its parts can be named', { timeout: 60_000 }, async t => {
  const { views, job, sessions } = await setup(t, { linger: 50 });
  await assert.rejects(views.control('shop', { events: [{ type: 'reload' }] }), /not open/);
  const { offered: { stream }, allowed } = await views.watch('shop');
  assert.equal((await picture(stream))[4], 255);
  await views.control('shop', { size: { width: 390.4, height: 60 } });
  await views.control('shop', { events: [{ type: 'down', x: 30, y: 30 }, { type: 'up', x: 30, y: 30 }] });
  const parts = await views.parts('shop');
  assert.deepEqual(parts.size, { width: 390, height: 240 });
  assert.deepEqual(parts.elements.map(({ tag, text, box }) => [tag, text, box]), [['button', 'Clicked', { x: 10, y: 10, width: 120, height: 40 }]]);
  await assert.rejects(views.control('shop', { size: { width: 'wide' } }), /needs a width/);
  const again = await views.watch('shop');
  assert.equal(sessions.length, 1);
  stream.destroy(); await delay(150); assert.equal(sessions[0].closed, false);
  job.state = 'stopped'; assert.throws(allowed, /not running/); await assert.rejects(views.parts('shop'), /not running/);
  again.offered.stream.destroy();
  for (let tries = 0; !sessions[0].closed && tries < 60; tries++) await delay(50);
  assert.equal(sessions[0].closed, true);
});

test('an app that does not answer says so and can be opened later, and old sign-ins are cleared', { timeout: 60_000 }, async t => {
  const { views, job, folder } = await setup(t, { ready: 300 }), url = job.url;
  job.url = 'http://127.0.0.1:1/';
  await assert.rejects(views.watch('shop'), /Shop does not answer/);
  assert.equal(views.open.size, 0);
  job.id = 'market'; job.url = url;
  const { offered: { stream } } = await views.watch('market');
  await picture(stream);
  assert.equal(existsSync(join(folder, '.apps', 'shop')), false); assert.deepEqual(readdirSync(join(folder, '.apps')), ['market']);
});
