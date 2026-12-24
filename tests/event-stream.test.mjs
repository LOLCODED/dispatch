import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { openEventStream } from '../src/event-stream.mjs';

test('a quiet stream keeps saying something until it is closed', async t => {
  const http = createServer((req, res) => { openEventStream(res, { everyMs: 10 }); res.flushHeaders(); }).listen(0, '127.0.0.1');
  t.after(() => { http.closeAllConnections(); http.close(); });
  await once(http, 'listening');
  const stop = new AbortController(), response = await fetch(`http://127.0.0.1:${http.address().port}`, { signal: stop.signal });
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  let text = '';
  for await (const chunk of response.body) { text += Buffer.from(chunk); if (text.split('still here').length > 3) break; }
  assert.match(text, /^(: still here\n\n){3}/);
  stop.abort();
});
