import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BrowserLive, browserEvents } from '../src/browser-live.mjs';
import { BrowserSession } from '../src/browser-session.mjs';

test('only known hands reach the browser', () => {
  assert.deepEqual(browserEvents([{ type: 'down', x: 4, y: 5, extra: 1 }, { type: 'key', key: 'Control+a' }, { type: 'key', key: '/' }, { type: 'text', text: 'é' }]), [{ type: 'down', x: 4, y: 5, button: 'left' }, { type: 'key', key: 'Control+a' }, { type: 'key', key: '/' }, { type: 'text', text: 'é' }]);
  for (const bad of [[], [{ type: 'goto', url: 'file:///' }], [{ type: 'constructor' }], [{ type: 'move', x: -1, y: 0 }], [{ type: 'key', key: 'a b' }], [{ type: 'text', text: '' }]]) assert.throws(() => browserEvents(bad));
});

test('the operator watches a real browser live and signs in while the agent waits', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-browser-live-')), page = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<body style="margin:0"><input style="position:fixed;left:0;top:0;width:200px;height:40px" oninput="document.title=this.value"><p>Sign in</p></body>'); });
  await new Promise(done => page.listen(0, '127.0.0.1', done));
  const session = new BrowserSession();
  t.after(async () => { await session.close(); page.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  await session.open({ profileDir: join(dir, 'profile') });
  const live = new BrowserLive({ browsers: new Map([['run', Promise.resolve(session)]]), engine: { get: id => ({ id }) } });
  await assert.rejects(live.watch('other'), /not open/);
  await session.call('navigate', { url: `http://127.0.0.1:${page.address().port}/` });

  const { offered: { stream }, allowed } = await live.watch('run'), first = await new Promise(done => stream.once('data', done));
  assert.deepEqual([first.readUInt32BE(0) + 4, first[4], first[5]], [first.length, 255, 216]);
  await live.control('run', { hold: true });
  let acted = false;
  const agent = session.call('snapshot').then(result => { acted = true; return result; });
  await live.control('run', { events: [{ type: 'down', x: 20, y: 20 }, { type: 'up', x: 20, y: 20 }, { type: 'text', text: 'me' }, { type: 'key', key: '!' }] });
  assert.equal(acted, false);
  stream.destroy();
  assert.equal((await agent).title, 'me!');
  assert.doesNotThrow(allowed);
});
