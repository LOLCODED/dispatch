// Run after desktop:build. No login shell, provider credentials or network.
import { Terminals } from '../src/terminals.mjs';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolve } from 'node:path';
process.env.SHELL = '/bin/sh';
const { spawn } = await import('node:child_process');
const helper = resolve('dist/Dispatch.app/Contents/Resources/dispatch-terminal');
const child = spawn(helper, ['18', '80', '/bin/sh', '-f'], { env: { PATH: '/bin:/usr/bin', ENV: '' } });
const frames = [];
const { createInterface } = await import('node:readline');
createInterface({ input: child.stdout }).on('line', (line) => frames.push(JSON.parse(line)));
const until = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await sleep(30);
  }
  throw new Error('Expected terminal frame not received');
};
try {
  const send = (data) => child.stdin.write(JSON.stringify(data) + '\n');
  send({ rows: 24, cols: 90 });
  send({ input: "printf '\\033[32m%s\\033[0m\\n' dispatch-ok\r" });
  await until(() => frames.some((f) => f.rows === 24 && f.spans.some((s) => s[2].includes('dispatch-ok') && s[3])));
  const terminals = new Terminals({}, resolve('dist/Dispatch.app/Contents/Resources'));
  const item = { info: { status: 'running' }, child, clients: new Set(), frame: JSON.stringify(frames.at(-1)) };
  terminals.sessions.set('check', item);
  for (let i = 0; i < 2; i++) {
    const res = new EventEmitter();
    res.writeHead = () => {};
    let data = '';
    res.write = (s) => (data += s);
    terminals.subscribe('check', res);
    assert.match(data, /dispatch-ok/);
    res.emit('close');
    assert.equal(item.clients.size, 0);
  }
  terminals.control('check', { input: 'exit 0\r' });
  await until(() => child.exitCode === 0);
  console.log('PTY input, color, resize, detach, reattach and exit passed.');
} finally {
  if (child.exitCode === null) child.kill();
}
