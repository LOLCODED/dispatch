import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliSessions } from '../src/cli-sessions.mjs';
import { commandFor } from '../src/terminal-profiles.mjs';
import { Terminals } from '../src/terminals.mjs';
import { claudeSaid, claudeSession, codexNames, codexSession, sessionId } from './cli-sessions-double.mjs';
import { liveFixture, until } from './live-double.mjs';

function device(t, projects) {
  const home = mkdtempSync(join(tmpdir(), 'dispatch-cli-sessions-')), store = join(home, 'store');
  mkdirSync(store);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, store, sessions: new CliSessions({ home, env: {}, projects: () => projects?.(store) ?? [] }) };
}

test('earlier sessions list what a person typed in Claude Code and Codex, newest first', async t => {
  const { home, store, sessions } = device(t, path => [{ id: 'p', name: 'Store', repositoryPath: path }]);
  mkdirSync(join(store, 'web'));
  claudeSession(home, 1, { cwd: join(store, 'web'), at: '2026-05-01T10:00:00Z', talk: [['user', 'Fix the total\nplease']] });
  codexSession(home, 2, { cwd: home, at: '2026-05-03T10:00:00Z', talk: [['user', 'Plan the week']] });
  codexSession(home, 3, { cwd: join(home, 'removed'), at: '2026-05-02T10:00:00Z', talk: [['user', 'Old work']] });
  assert.deepEqual(await sessions.list(), [
    { id: sessionId(2), cli: 'codex', name: 'Plan the week', at: '2026-05-03T10:00:00.000Z', projectId: undefined, where: 'Home folder', gone: false, path: '~' },
    { id: sessionId(3), cli: 'codex', name: 'Old work', at: '2026-05-02T10:00:00.000Z', projectId: undefined, where: 'removed', gone: true, path: '~/removed' },
    { id: sessionId(1), cli: 'claude', name: 'Fix the total please', at: '2026-05-01T10:00:00.000Z', projectId: 'p', where: 'Store', gone: false, path: '~/store/web' },
  ]);
});

test('sessions of dispatch, scripts and empty ones stay out of the list', async t => {
  const { home, store, sessions } = device(t), talk = [['user', 'Do it']];
  claudeSession(home, 1, { cwd: store, entrypoint: 'sdk-cli', talk });
  claudeSession(home, 2, { cwd: join(home, 'conversations', sessionId(9)), talk });
  claudeSession(home, 3, { cwd: store, talk: [['user', '<command-name>/clear</command-name>'], ['user', '[Request interrupted by user]']] });
  codexSession(home, 4, { cwd: store, originator: 'dispatch', source: 'vscode', talk });
  codexSession(home, 5, { cwd: store, originator: 'codex_exec', source: 'exec', talk });
  codexSession(home, 6, { cwd: store, originator: 'codex-tui', source: { subagent: 'review' }, talk });
  assert.deepEqual(await sessions.list(), []);
});

test('a session has the name its person or CLI gave it, and its first words when that name is only a cut of them', async t => {
  const { home, store, sessions } = device(t), names = async () => Object.fromEntries((await sessions.list()).map(({ id, name }) => [id, name]));
  const claude = claudeSession(home, 1, { cwd: store, talk: [['user', 'hello']], extra: [{ type: 'ai-title', aiTitle: 'Early title' }, claudeSaid('assistant', 'x'.repeat(400 * 1024)), { type: 'ai-title', aiTitle: 'Newest title' }] });
  codexSession(home, 2, { cwd: store, talk: [['user', 'Change the header colour of the shop']] });
  codexSession(home, 3, { cwd: store, talk: [['user', 'Make it better']] });
  codexSession(home, 4, { cwd: store, talk: [['user', 'long '.repeat(100)]] });
  codexNames(home, [[2, 'Change the header col'], [3, 'First name'], [3, 'Improve the menu']]);
  const found = await names();
  assert.equal(found[sessionId(1)], 'Newest title');
  assert.equal(found[sessionId(2)], 'Change the header colour of the shop');
  assert.equal(found[sessionId(3)], 'Improve the menu');
  assert.equal(found[sessionId(4)].length, 160);
  appendFileSync(claude, JSON.stringify({ type: 'custom-title', customTitle: 'My name' }) + '\n');
  assert.equal((await names())[sessionId(1)], 'My name');
});

test('a first message behind a lot of context is still found, and broken files say nothing', async t => {
  const { home, store, sessions } = device(t);
  claudeSession(home, 1, { cwd: store, extra: [claudeSaid('user', 'y'.repeat(700 * 1024), { isMeta: true }), claudeSaid('user', 'Late question')] });
  const broken = claudeSession(home, 2, { cwd: store, talk: [['user', 'Fine']] });
  writeFileSync(broken, 'not json\n{"type":"user","cwd":7,"customTitle":{},"message":{"content":"Hi"}}\n{"type":"user","message":null}\n[]\nnull\n');
  assert.deepEqual((await sessions.list()).map(({ name }) => name), ['Late question']);
  assert.deepEqual(await new CliSessions({ home: join(home, 'nobody'), env: {} }).list(), []);
});

test('reading a session shows the person’s messages and the answer to each', async t => {
  const { home, store, sessions } = device(t);
  claudeSession(home, 1, { cwd: store, talk: [['user', 'One'], ['assistant', 'Looking'], ['assistant', 'Done one'], ['user', '<local-command-stdout>noise</local-command-stdout>'], ['user', 'Two']], extra: [claudeSaid('assistant', 'Helper', { isSidechain: true })] });
  assert.deepEqual(await sessions.read(sessionId(1)), { asked: 2, hidden: 0, messages: [{ you: true, text: 'One' }, { you: false, text: 'Done one' }, { you: true, text: 'Two' }] });
  for (const id of [sessionId(2), '../../etc/passwd', undefined]) await assert.rejects(sessions.read(id), { status: 404 });
});

test('continuing starts the CLI once, in the session’s own folder, and only by a known id', async t => {
  const { home, store, sessions } = device(t), { engine, dir } = await liveFixture(t, { desktop: true });
  writeFileSync(join(dir, 'dispatch-terminal'), `#!/usr/bin/env node\nconsole.log(JSON.stringify({ spans: [[0, 0, process.cwd() + ' ' + process.argv.slice(2).join(' ')]] })); process.stdin.resume();\n`, { mode: 0o700 });
  const terminals = new Terminals(engine, dir), asked = [];
  t.after(() => terminals.close());
  terminals.earlier = sessions;
  terminals.profiles.resolve = async (profile, options) => { asked.push([profile, options]); return ['/bin/sh']; };
  codexSession(home, 1, { cwd: store, talk: [['user', 'Go on']] });
  codexSession(home, 2, { cwd: join(home, 'removed'), talk: [['user', 'Old']] });
  const [first, second] = await Promise.all([terminals.resume(sessionId(1)), terminals.resume(sessionId(1))]);
  assert.equal(first.id, second.id);
  assert.equal((await terminals.resume(sessionId(1))).id, first.id);
  assert.equal(first.name, 'store');
  assert.deepEqual(asked[0], ['codex', { access: 'standard', history: sessionId(1) }]);
  await assert.rejects(terminals.resume(sessionId(2)), { status: 409 });
  await assert.rejects(terminals.resume(sessionId(3)), { status: 404 });
});

test('a new terminal knows its session: Claude Code is told one, Codex is recognized when it can be no other', async t => {
  const { home, store, sessions } = device(t), { engine, dir } = await liveFixture(t, { desktop: true }), started = [];
  writeFileSync(join(dir, 'dispatch-terminal'), `#!/usr/bin/env node\nconst frame = () => console.log(JSON.stringify({ spans: [[0, 0, process.argv.slice(2).join(' ')]] })); frame(); process.stdin.on('data', frame);\n`, { mode: 0o700 });
  const terminals = new Terminals(engine, dir), project = engine.store.state.projects[0];
  t.after(() => terminals.close());
  terminals.earlier = sessions;
  terminals.profiles.resolve = async profile => { started.push(profile); return [profile]; };
  const start = profile => terminals.start({ profile, access: 'standard', projectId: project.id }), shown = id => terminals.get(id).frame ?? '';
  const claude = await start('claude'), codex = await start('codex'), shell = await start('shell');
  await until(() => shown(claude.id) && shown(codex.id));
  assert.match(claude.sessionId, /^[0-9a-f-]{36}$/); assert.ok(shown(claude.id).includes(`--session-id ${claude.sessionId}`));
  assert.equal(shell.sessionId, undefined); assert.equal(codex.sessionId, undefined);
  codexSession(home, 1, { cwd: project.repositoryPath, began: '2026-01-01T00:00:00Z', talk: [['user', 'Before']] });
  codexSession(home, 2, { cwd: store, began: new Date().toISOString(), talk: [['user', 'Elsewhere']] });
  codexSession(home, 3, { cwd: project.repositoryPath, began: new Date().toISOString(), talk: [['user', 'This one']] });
  terminals.get(codex.id).identifyAt = 0;
  terminals.control(codex.id, { input: 'x' });
  await until(() => codex.sessionId);
  assert.equal(codex.sessionId, sessionId(3));
  assert.equal(await sessions.begun('codex', project.repositoryPath, 0, []), undefined);
});

test('only a session id can follow the resume command', () => {
  assert.deepEqual(commandFor('claude', 'standard', sessionId(1)), ['claude', '--resume', sessionId(1)]);
  assert.deepEqual(commandFor('codex', 'standard', sessionId(1)), ['codex', 'resume', sessionId(1)]);
  for (const history of ['--dangerously-skip-permissions', `${sessionId(1)} --yolo`, `${sessionId(1)}\n`, 1, {}, [sessionId(1)]]) assert.throws(() => commandFor('claude', 'standard', history), /Choose a session/);
});
