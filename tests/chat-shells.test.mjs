import { EventEmitter } from 'node:events';
import { HostAccess } from '../src/host-access.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Terminals } from '../src/terminals.mjs';
import { createServer } from '../src/server.mjs';
import { git } from '../src/local-tools.mjs';
import { gated, liveFixture, settle, temporaryRepository, unitCheck, until } from './live-double.mjs';

async function setup(t, options) {
  const fixture = await liveFixture(t, { desktop: true, ...options });
  const { dir, engine } = fixture;
  writeFileSync(join(dir, 'dispatch-terminal'), '#!/usr/bin/env node\nconsole.log(JSON.stringify({spans:[]})); process.stdin.resume();\n', { mode: 0o700 });
  const terminals = new Terminals(engine, dir);
  t.after(() => terminals.close());
  return { ...fixture, terminals };
}

test('active worktrees stay scoped and validated without enabling CLI launches or losing successful shells', async t => {
  const gate = gated();
  const { terminals, live, project, engine } = await setup(t, { behavior: gate.behavior });
  const { dir, repo } = await temporaryRepository();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const linked = await live.saveProject({ repositoryPath: repo, confirmed: true, baseBranch: 'main', validation: [unitCheck] });
  const scope = { id: 'abc', name: 'Workspace', projectIds: [project.id, linked.id] };
  await live.settingsRegistry.set('desktop.workspaces', [scope]);
  const run = await live.create({ projectIds: scope.projectIds, workspaceId: scope.id, input: 'Update both' });
  await until(() => run.status === 'implementing');
  const [a, b] = terminals.shells(run.id).directories;
  assert.equal(a.kind, 'Worktree');
  assert.equal(a.path, realpathSync(run.workspace));
  assert.equal(b.path, realpathSync(run.linked[0].workspace));
  assert.notEqual(a.id, b.id);
  await assert.rejects(terminals.start({ runId: run.id, profile: 'shell', access: 'standard' }), /stopped/);
  for (const option of [{ cwd: repo }, { profile: 'shell' }, { additional: 'yes' }, { input: 'exit' }, { access: 'full' }])
    await assert.rejects(terminals.startShell(run.id, { directoryId: a.id, ...option }), /Choose/);
  await assert.rejects(terminals.startShell(run.id, { directoryId: repo }), /no longer available/);

  const starts = [a, a, b].map(d => terminals.startShell(run.id, { directoryId: d.id }));
  await live.settingsRegistry.set('desktop.workspaces', [{ ...scope, projectIds: [project.id] }]);
  const [first, duplicate, other] = await Promise.allSettled(starts);
  assert.equal(first.status, 'fulfilled', first.reason);
  assert.equal(first.value.id, duplicate.value.id);
  assert.equal(first.value.profile, 'shell');
  assert.equal(first.value.access, 'standard');
  assert.equal(other.status, 'rejected');
  assert.match(terminals.shells(run.id).directories[1].error, /connection/);
  assert.equal(terminals.shells(run.id).sessions.length, 1);
  const added = await terminals.startShell(run.id, { directoryId: a.id, additional: true });
  assert.notEqual(added.id, first.value.id);
  assert.equal(run.status, 'implementing');
  await live.settingsRegistry.set('desktop.workspaces', [scope]);
  run.scope.projectIds = [project.id];
  await assert.rejects(terminals.startShell(run.id, { directoryId: b.id }), /no longer available/);
  run.scope.projectIds = scope.projectIds;
  gate.release();
  await settle(engine, run);
  const next = await live.followup(run.id, { input: 'Check again' });
  await settle(engine, next);
  assert.throws(() => terminals.shells(run.id), /latest/);
  assert.equal((await terminals.startShell(next.id, { directoryId: a.id })).id, first.value.id);
  await git(b.path, ['switch', '--detach']);
  await assert.rejects(terminals.startShell(next.id, { directoryId: b.id }), /no longer available/);
  next.worktreeRemovedAt = new Date().toISOString();
  assert.throws(() => terminals.shells(next.id), /latest/);
});

test('a private conversation cannot substitute another directory or a different conversation, including during launch', async t => {
  const { terminals, live, engine, repo, adapter } = await setup(t, { behavior: () => ({ outcome: 'completed', sessionId: 'reply' }) });
  const ask = async input => settle(engine, await live.create({ input, kind: 'answer' }, { director: true }));
  const first = await ask('Why did this happen?'), second = await ask('Which file?');
  const [a] = terminals.shells(first.id).directories;
  assert.equal(a.kind, 'Conversation');
  assert.equal(a.path, realpathSync(first.workspace));
  await assert.rejects(terminals.startShell(second.id, { directoryId: a.id }), /no longer available/);
  const pending = terminals.startShell(first.id, { directoryId: a.id });
  renameSync(first.workspace, first.workspace + '-old');
  symlinkSync(repo, first.workspace);
  await assert.rejects(pending, /no longer available/);
  rmSync(first.workspace);
  assert.match(terminals.shells(first.id).directories[0].error, /missing/);
  mkdirSync(first.workspace);
  await assert.rejects(terminals.startShell(first.id, { directoryId: a.id }), /no longer available/);
  assert.equal(terminals.list().length, 0);
  assert.equal(adapter.calls.length, 2);
  assert.equal(first.baseSha, undefined);
});

for (const folder of [true, false]) test('read-only turns use the current saved ' + (folder ? 'folder' : 'repository'), async t => {
  const { terminals, live, engine, project } = await setup(t, { folder, behavior: () => ({ outcome: 'completed', sessionId: 'answer' }) });
  const run = await live.create({ input: 'Read the project', kind: 'answer', projectId: project.id });
  await settle(engine, run);
  const [choice] = terminals.shells(run.id).directories;
  assert.equal(choice.path, project.repositoryPath);
  assert.equal(choice.kind, folder ? 'Folder' : 'Repository');
  const unavailable = new Terminals(engine, join(engine.dataDir, 'missing'));
  await assert.rejects(unavailable.startShell(run.id, { directoryId: choice.id }), /host shell/);
  assert.deepEqual(unavailable.list(), []);
  project.repositoryPath += '-changed';
  await assert.rejects(terminals.startShell(run.id, { directoryId: choice.id }), /no longer available/);
});

test('shell choices and launches require authenticated desktop requests with a trusted origin', async t => {
  const { engine, live, dir, project } = await setup(t, { behavior: () => ({ outcome: 'completed', sessionId: 'answer' }) });
  const run = await live.create({ input: 'Summarize', kind: 'answer', projectId: project.id });
  await settle(engine, run);
  const server = createServer(engine, { desktop: { token: 'sample', resources: dir } });
  t.after(() => server.stopDesktop());
  const auth = 'Basic ' + Buffer.from('desktop:sample').toString('base64');
  const request = (authorization, data, origin) => new Promise(resolve => {
    const req = Object.assign(Readable.from(data ? [JSON.stringify(data)] : []), {
      url: '/api/runs/' + run.id + '/shells', method: data ? 'POST' : 'GET',
      headers: { host: '127.0.0.1:4321', authorization, origin, 'content-type': 'application/json' },
    });
    server.emit('request', req, {
      socket: { localPort: 4321 }, setHeader() {}, writeHead(status) { this.status = status; },
      end(body) { resolve({ status: this.status, body: body && JSON.parse(body) }); },
    });
  });
  assert.equal((await request()).status, 401);
  const selection = { directoryId: (await request(auth)).body.directories[0].id };
  assert.equal((await request(null, selection)).status, 401);
  assert.equal((await request(auth, selection, 'https://example.org')).status, 403);
  assert.equal((await request(auth, { ...selection, path: '/' })).status, 400);
  const started = await request(auth, selection);
  assert.equal(started.status, 201);
  assert.equal(started.body.chatShell, true);
  assert.equal(started.body.id, (await request(auth)).body.sessions[0].id);
});

test('one viewer keeps the latest frame per pane under backpressure and detaches all clients together', () => {
  const terminals = new Terminals({}, '.');
  const res = new EventEmitter(), messages = [];
  res.writeHead = () => {};
  res.write = line => { if (line.startsWith('data: ')) messages.push(JSON.parse(line.slice(6))); };
  for (const id of ['a', 'b']) terminals.sessions.set(id, { info: { status: 'running' }, frame: '{"rows":20}', clients: new Set() });
  assert.throws(() => terminals.stream(['a', 'a'], res), /distinct/);
  assert.throws(() => terminals.stream(['outside'], res), /distinct/);
  res.writableNeedDrain = true;
  terminals.stream(['a', 'b'], res);
  const item = terminals.get('b');
  item.frame = '{"rows":30}';
  for (const client of item.clients) client.frame(item.frame);
  assert.equal(messages.length, 0);
  res.writableNeedDrain = false;
  res.emit('drain');
  assert.deepEqual(messages, [{ id: 'a', frame: { rows: 20 } }, { id: 'b', frame: { rows: 30 } }]);
  res.emit('close');
  assert.equal(terminals.get('a').clients.size + terminals.get('b').clients.size, 0);
});

test('a paired host revokes the combined terminal viewer with the device', async t => {
  const { engine } = await setup(t);
  const origin = 'https://desk.example.test', host = new URL(origin).host;
  const access = new HostAccess(origin, engine.store.db);
  const { code } = access.control({ action: 'pair' });
  const request = Object.assign(Readable.from([new URLSearchParams({ code, name: 'Tablet' }).toString()]), {
    method: 'POST', headers: { host, origin, 'content-type': 'application/x-www-form-urlencoded' },
  });
  let cookie;
  await access.authorize(request, {
    writeHead(status, headers) { assert.equal(status, 303); cookie = headers['Set-Cookie'][0].split(';')[0]; },
    end() {},
  }, '/pair');
  const viewer = new EventEmitter();
  let stopped = false;
  viewer.end = () => { stopped = true; viewer.emit('close'); };
  const view = { method: 'GET', headers: { host, cookie } };
  assert.equal(await access.authorize(view, viewer, '/api/terminals/stream'), true);
  assert.equal(stopped, false);
  const [device] = access.control({ action: 'devices' });
  access.control({ action: 'revoke', id: device.id });
  assert.equal(stopped, true);
  await assert.rejects(access.authorize({ method: 'POST', headers: { host, cookie, origin } }, { setHeader() {} }, '/api/runs/aa/shells'), /Pair/);
});
