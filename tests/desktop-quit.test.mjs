import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test('native quit stops the service, releases the store and requires confirmation for a live terminal', { timeout: 30000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-quit-'));
  const endpoint = join(dir, 'desktop.json'), lock = join(dir, 'server.lock');
  // Stand in for the packaged PTY helper without running a shell or a provider.
  writeFileSync(join(dir, 'dispatch-terminal'), '#!/usr/bin/env node\nprocess.stdin.resume();\n', { mode: 0o700 });
  let child;
  t.after(() => {
    if (child?.exitCode === null) child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  for (const withTerminal of [true, false]) {
    child = spawn(process.execPath, ['src/server.mjs'], {
      env: { ...process.env, DISPATCH_DESKTOP: dir, DISPATCH_DATA_DIR: dir, PORT: '0', SHELL: process.execPath },
      stdio: 'ignore',
    });
    const exited = once(child, 'exit');
    while (!existsSync(endpoint) && child.exitCode === null) await delay(25);
    const { port, token, pid } = JSON.parse(readFileSync(endpoint, 'utf8'));
    assert.equal(pid, child.pid);
    const base = 'http://127.0.0.1:' + port;
    const basic = 'Basic ' + Buffer.from('desktop:' + token).toString('base64');
    const post = (path, data, headers = {}) => fetch(base + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(data),
    });
    const quit = (confirmed, headers) => post('/api/desktop/quit', { confirmed }, headers);
    assert.equal((await quit(true, { authorization: basic })).status, 403);
    assert.equal((await quit(true, { origin: base })).status, 403);
    assert.equal((await quit('false')).status, 400);
    if (withTerminal) {
      const start = await post('/api/terminals', { profile: 'shell', access: 'standard' }, { authorization: basic });
      assert.equal(start.status, 201);
      const warning = await quit(false);
      assert.equal(warning.status, 409);
      assert.deepEqual(await warning.json(), { running: 1, working: false, jobs: [] });
      assert.equal((await quit(false)).status, 409);
    }
    const check = await post('/api/desktop/quit', { check: true });
    assert.equal(check.status, 200);
    assert.deepEqual(await check.json(), { running: withTerminal ? 1 : 0, working: false, chats: 0, jobs: [] });
    // A viewer can have an unfinished request while waiting for quit to return.
    const viewer = connect(port, '127.0.0.1');
    await once(viewer, 'connect');
    viewer.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\n');
    // A forced close can reach the viewer as a reset, which is still a close.
    viewer.on('error', () => {});
    const closed = new Promise(resolve => viewer.once('close', resolve));
    assert.equal((await quit(withTerminal)).status, 200);
    await closed;
    assert.deepEqual(await exited, [0, null]);
    assert.ok(!existsSync(endpoint) && !existsSync(lock));
  }
});
