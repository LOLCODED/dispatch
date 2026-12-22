// Run after desktop:build. Use temporary repositories and an isolated shell.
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

import test from 'node:test';
import { rmSync } from 'node:fs';
import { liveFixture, temporaryRepository, unitCheck, until as waitForRun, waitsForAbort } from '../tests/live-double.mjs';

test('simultaneous agents and operator PTYs use distinct worktrees and reconnect over one stream', async t => {
  const { live, engine, project, adapter } = await liveFixture(t, { desktop: true, concurrency: 2, behavior: waitsForAbort });
  const { dir, repo } = await temporaryRepository();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const second = await live.saveProject({ repositoryPath: repo, baseBranch: 'main', confirmed: true, validation: [unitCheck] });
  const first = await live.create({ input: 'First task', projectId: project.id });
  const both = await live.create({ input: 'Second task', projectIds: [project.id, second.id] });
  await waitForRun(() => adapter.calls.length === 2);
  const terminals = new Terminals(engine, resolve('dist/Dispatch.app/Contents/Resources'));
  // Never load user startup files in smoke tests.
  t.mock.method(terminals.profiles, 'resolve', async (profile, options) => {
    assert.equal(profile, 'shell');
    assert.equal(options.access, 'standard');
    return ['/bin/sh', '-if'];
  });
  const choices = [first, both].flatMap(run => terminals.shells(run.id).directories.map(d => ({ ...d, runId: run.id })));
  assert.equal(new Set(choices.map(d => d.path)).size, 3);
  const start = choice => terminals.startShell(choice.runId, { directoryId: choice.id });
  const viewer = new EventEmitter();
  const screens = new Map(), exits = [];
  viewer.writeHead = () => {};
  viewer.write = line => {
    if (!line.startsWith('data: ')) return;
    const { id, frame, exit } = JSON.parse(line.slice(6));
    if (exit) exits.push(id);
    else screens.set(id, frame);
  };
  try {
    const sessions = await Promise.all(choices.map(start));
    const ids = sessions.map(s => s.id);
    assert.equal(new Set(ids).size, 3);
    assert.equal((await start(choices[0])).id, ids[0]);
    terminals.stream(ids, viewer);
    for (const [n, id] of ids.entries()) {
      terminals.control(id, { rows: 20 + n, cols: 180 });
      terminals.control(id, { input: 'test -t 0 && pwd -P\r' });
    }
    const check = () => ids.every((id, n) => screens.get(id)?.rows === 20 + n &&
      screens.get(id).spans.some(span => span[2].includes(choices[n].path)));
    await until(check);
    viewer.emit('close');
    assert.ok(ids.every(id => !terminals.get(id).clients.size));
    screens.clear();
    terminals.stream(ids, viewer);
    assert.ok(check());
    terminals.control(ids[0], { input: 'exit 0\r' });
    await until(() => exits.includes(ids[0]));
    assert.equal(engine.active.size, 2);
    assert.ok(ids.slice(1).every(id => terminals.get(id).info.status === 'running'));
  } finally {
    viewer.emit('close');
    const children = [...terminals.sessions.values()].map(item => item.child);
    terminals.close();
    await until(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
    assert.deepEqual(terminals.list(), []);
  }
});
