import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { Engine } from '../src/engine.mjs';
import { Tasks } from '../src/tasks.mjs';
import { boardView } from '../src/board-state.mjs';
import { createServer } from '../src/server.mjs';
import { Director, policies, slot } from '../src/director.mjs';
import { commandFor, Terminals } from '../src/terminals.mjs';
import { TerminalProfiles } from '../src/terminal-profiles.mjs';
import { accountOf } from '../src/provider-account.mjs';
import { providerStates, signOutProvider } from '../src/provider-setup.mjs';
import { leaves, placePanel, prune, replacePanel, restoreLayout, single } from '../src/session-layout.mjs';
import { validSessionLayout } from '../src/preferences.mjs';
import { verifyEvent } from '../src/review-events.mjs';
import queues, { incidents } from '../desktop/sources/queues/index.mjs';

function setup(t, seed) {
  const dataDir = mkdtempSync(join(tmpdir(), 'desktop-'));
  if (seed) writeFileSync(join(dataDir, 'state.json'), JSON.stringify(seed));
  const engine = new Engine({ dataDir, desktop: true });
  t.after(async () => {
    await engine.shutdown();
    engine.store.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return engine;
}

test('desktop migrates once and keeps workspace settings after restart', (t) => {
  const engine = setup(t, { version: 2, runs: [], accessMode: 'worktrees' });
  assert.equal(engine.store.state.accessMode, 'worktrees');
  engine.store.state.accessMode = 'home';
  engine.store.save();
  const second = new Engine({ dataDir: engine.dataDir, desktop: true });
  assert.equal(second.store.state.accessMode, 'home');
  second.store.db.close();
});

test('quitting asks about active work and ignores parked tasks and completed terminals', async t => {
  const engine = setup(t);
  const quit = t.mock.fn();
  const server = createServer(engine, { desktop: { resources: '.', token: 'test', quit } });
  t.after(() => server.stopDesktop());
  t.mock.method(Terminals.prototype, 'list', () => [{ status: 'exited' }]);
  const request = () => new Promise(resolve => {
    const req = Object.assign(Readable.from(['{"confirmed":false}']), {
      url: '/api/desktop/quit', method: 'POST',
      headers: { host: '127.0.0.1:4321', authorization: 'Bearer test', 'content-type': 'application/json' },
    });
    server.emit('request', req, {
      socket: { localPort: 4321 }, setHeader() {}, writeHead(status) { this.status = status; },
      end(text) { resolve({ status: this.status, body: JSON.parse(text) }); },
    });
  });
  engine.runs.push({ status: 'blocked' });
  engine.active.set('a', { controller: new AbortController(), promise: Promise.resolve() });
  assert.deepEqual(await request(), { status: 409, body: { running: 0, working: true, jobs: [] } });
  assert.equal(quit.mock.callCount(), 0);
  engine.active.clear();
  assert.equal((await request()).status, 200);
  assert.equal(quit.mock.callCount(), 1);
});

test('a terminal resolving its provider during quit cannot outlive the service', async t => {
  const engine = setup(t);
  const terminals = new Terminals(engine, '.');
  t.mock.method(terminals.profiles, 'resolve', async () => ['shell']);
  const start = terminals.start({ profile: 'shell' });
  await engine.shutdown();
  await assert.rejects(start, /Service is stopping/);
  assert.deepEqual(terminals.list(), []);
});

test('desktop requires service authentication and refuses foreign origins and branch landing', async (t) => {
  const engine = setup(t);
  const server = createServer(engine, { desktop: { resources: '.', token: 'test' } });
  assert.deepEqual(await engine.live.loadConnectors(), []);
  const auth = 'Basic ' + Buffer.from('desktop:test').toString('base64');
  function request(url, authorization, origin, data) {
    return new Promise((resolve) => {
      const req = Object.assign(Readable.from(data ? [JSON.stringify(data)] : []), {
        url,
        method: data ? 'POST' : 'GET',
        headers: { host: '127.0.0.1:4321', authorization, origin, 'content-type': 'application/json' },
      });
      const res = {
        socket: { localPort: 4321 },
        setHeader() {},
        writeHead(status) {
          this.status = status;
        },
        end(body) {
          resolve({ status: this.status, body });
        },
      };
      server.emit('request', req, res);
    });
  }
  assert.equal((await request('/api/workspace')).status, 401);
  assert.equal((await request('/api/terminals/profiles')).status, 401);
  const confirmation = { token: 'unknown', operation: 'confirm' };
  assert.equal((await request('/api/director/actions', undefined, undefined, confirmation)).status, 401);
  assert.equal((await request('/api/director/actions', auth, 'https://example.org', confirmation)).status, 403);
  assert.equal((await request('/api/director/actions', auth, undefined, confirmation)).status, 409);
  assert.equal((await request('/api/terminals/profiles', auth, undefined, { profile: 'constructor' })).status, 400);
  assert.equal((await request('/api/workspace', auth, 'https://example.org')).status, 403);
  const reply = await request('/api/workspace', auth);
  assert.equal(reply.status, 200);
  const state = JSON.parse(reply.body);
  assert.equal(state.accessMode, 'full');
  assert.equal(state.desktop, true);
  const message = async (input) =>
    JSON.parse((await request('/api/director/messages', auth, undefined, { kind: 'auto', input })).body);
  assert.match((await message('Brief me')).message, /Needs you/);
  assert.equal((await message('Pause workflows')).confirm, 'pause');
  const submitted = [];
  t.mock.method(engine.live, 'create', async (input, opts) => {
    submitted.push({ input, opts });
    return { id: 'thread', kind: input.kind };
  });
  assert.equal(state.chatActions, false);
  const query = { input: 'Archive my drafts' };
  assert.deepEqual(JSON.parse((await request('/api/director/messages', auth, undefined, { ...query, kind: 'matchAction' })).body), {});
  assert.deepEqual(JSON.parse((await request('/api/director/messages', auth, undefined, { ...query, kind: 'previewAction' })).body), { matched: false });
  assert.equal((await message(query.input)).kind, 'answer');
  assert.equal((await message('a vague idea')).kind, 'answer');
  assert.equal((await message('Check the status of PR #42')).kind, 'answer');
  assert.equal((await message('Fix the queue')).kind, 'change');
  assert.equal(submitted.length, 4);
  assert.ok(submitted.every(request => request.opts.director));
  assert.equal(engine.runs.length, 0);
  assert.equal(engine.store.state.directorPaused, undefined);
  assert.deepEqual(state.workflows, []);
  assert.equal(state.sources[0].id, 'queues');
  assert.equal((await request('/api/landings', auth, undefined, { runIds: ['a1'] })).status, 403);
  assert.equal((await request('/api/landings', auth, undefined, { runIds: ['a1'], push: true })).status, 404);
  engine.live.setAfk(true);
  assert.equal(engine.live.runAccess({ access: 'worktrees' }), 'worktrees');
});

test('profiles preserve CLI defaults and reject unsupported permission promises', () => {
  assert.deepEqual(commandFor('codex', 'standard'), ['codex']);
  assert.ok(commandFor('codex', 'full').includes('danger-full-access'));
  assert.ok(commandFor('claude', 'full').includes('bypassPermissions'));
  assert.throws(() => commandFor('shell', 'read-only'));
  assert.throws(() => commandFor('constructor', 'full'));
});

test('FTS matches task history and purges deleted runs', (t) => {
  const engine = setup(t);
  const director = new Director(engine);
  engine.runs.push({ id: '1', title: 'Fix a form', summary: 'Autumn Intake', branch: 'registration/293', status: 'ready' });
  assert.equal(director.search('intake 293')[0].id, '1');
  assert.deepEqual(director.search('" OR *'), []);
  engine.runs[0].events = [{ kind: 'message', message: 'The service refuses bursts, so it will retry after 30 seconds.' }];
  assert.match(director.search('refuses retry')[0].excerpt, /\u0001refuses\u0002 bursts.*\u0001retry\u0002/);
  engine.runs.pop();
  assert.deepEqual(director.search('intake'), []);
});

test('local weekday slots support recovery after sleep and weekend pauses', () => {
  assert.equal(slot('tickets', new Date(2026, 11, 21, 12, 29)), '2026-12-21 09:00');
  assert.equal(slot('tickets', new Date(2026, 11, 21, 12, 30)), '2026-12-21 12:30');
  assert.equal(slot('tickets', new Date(2026, 11, 19, 15, 1)), null);
  assert.equal(slot('reviews', new Date(2026, 11, 19, 15, 8)), '2026-12-19 15:05');
});

test('a signed burst of 100 deliveries yields one refresh and no green-check worker', async (t) => {
  const engine = setup(t);
  const sha = 'a'.repeat(40),
    url = 'https://github.com/example/app/pull/42';
  const bytes = Buffer.from(
    JSON.stringify({ repository: { full_name: 'example/app' }, check_run: { head_sha: sha, pull_requests: [{ number: 42 }] } }),
  );
  const signature = 'sha256=' + createHmac('sha256', 'secret').update(bytes).digest('hex');
  assert.throws(() => verifyEvent(bytes, signature, 'wrong'));
  const targets = verifyEvent(bytes, signature, 'secret');
  const run = {
    id: 'run',
    projectId: 'p',
    status: 'ready',
    delivery: { pushedAt: 'now', headSha: sha, pr: { url, state: 'OPEN', headRefOid: sha } },
  };
  let calls = 0;
  engine.live = {
    projects: [{ id: 'p' }],
    connectors: { active: () => true, allows: () => true, deliveryConnector: () => ({ id: 'forge' }) },
    pullRequests: { watched: () => [run], repair: () => assert.fail('unexpected worker') },
    refreshDelivery: () => calls++,
  };
  const director = new Director(engine);
  engine.store.state.workflows = [{ projectId: 'p', source: 'reviews', mode: 'active' }];
  const now = new Date(2026, 11, 21, 9);
  await director.tick(now);
  assert.equal(calls, 1);
  for (let i = 0; i < 100; i++) director.events.receive('delivery-' + i, targets, [run], now.getTime());
  assert.equal(director.events.receive('delivery-0', targets, [run], now.getTime()).duplicate, true);
  assert.equal(director.events.receive('stale', [{ url, sha: 'old' }], [run], now.getTime()).queued, 0);
  const later = new Date(now.getTime() + 31000);
  assert.equal(director.events.due(later.getTime())[0].count, 100);
  await director.tick(later);
  await director.tick(later);
  assert.equal(calls, 2);
  assert.equal(director.events.due(later.getTime()).length, 0);
});

test('observe never dispatches, active claims once, failed intake is retryable', async (t) => {
  const engine = setup(t);
  let calls = 0;
  engine.live = {
    projects: [{ id: 'p' }],
    registry: { hook: () => true },
    connectors: {
      active: () => true,
      identify: () => ({ ref: { id: 42 } }),
      invoke: async () => [{ key: '42', input: 'example/42' }],
    },
    create: async () => {
      calls++;
      if (calls === 1) throw new Error('offline');
      return { id: 'r', title: 'task' };
    },
  };
  const director = new Director(engine);
  const workflow = { projectId: 'p', source: 'tickets', mode: 'observe', connector: 'test' };
  assert.throws(() => policies(engine.live, [workflow, workflow]));
  engine.store.state.workflows = policies(engine.live, [workflow]);
  await director.tick(new Date(), true);
  assert.equal(calls, 0);
  engine.store.state.workflows = policies(engine.live, [{ ...workflow, mode: 'active' }]);
  for (let i = 0; i < 4; i++) await director.tick(new Date(), true);
  assert.equal(calls, 2);
  assert.equal(director.recent().filter((row) => row.run === 'r').length, 1);
});

test('query excludes closed and linked work, and mail recovery suppresses incidents', async () => {
  const runProcess = async (_, args) => {
    const item = args[args.indexOf('--id') + 1];
    return {
      exitCode: 0,
      output: JSON.stringify(
        args.includes('query')
          ? [{ id: 1 }, { id: 2 }, { id: 3 }]
          : {
              fields: { 'System.TeamProject': 'Sample', 'System.ClosedDate': item === '1' ? 'yesterday' : null },
              relations: item === '2' ? [{ url: 'PullRequestId/2' }] : [],
            },
      ),
    };
  };
  const result = await queues({ runProcess, localEnvironment: () => ({}) }).actions.scan.hooks['workflow.scan'](
    { source: 'tickets' },
    { settings: { organization: 'https://dev.azure.com/example', project: 'Sample', query: 'a'.repeat(36) } },
  );
  assert.equal(result.length, 1);
  assert.match(result[0].input, /edit\/3$/);
  const sender = 'alerts@example.org';
  const mail = (time, status) => ({
    from: { emailAddress: { address: sender } },
    subject: '[' + status + '] Reports',
    receivedDateTime: time,
  });
  assert.deepEqual(incidents([mail('02', 'RECOVERED'), mail('01', 'URGENT')], sender), []);
  assert.equal(incidents([mail('01', 'URGENT')], sender)[0].kind, 'answer');
});

import approved from '../desktop/optional/approved/index.mjs';
import { liveFixture, settle } from './live-double.mjs';
import { Delivery } from '../src/delivery.mjs';

test('saved desktop handoffs skip broken setup, keep task identity and never publish', async (t) => {
  const { live, engine, project, adapter } = await liveFixture(t, {
    desktop: true,
    project: { setup: [{ command: process.execPath, args: ['-e', 'process.exit(2)'] }] },
    behavior: () => ({ outcome: 'completed', sessionId: 'answer', summary: 'Review complete' }),
  });
  const tasks = new Tasks(live);
  const save = input => tasks.save({ projectId: project.id, input });
  const review = save('PR #42 · Waiting on CI\nRead-only handoff. Check the head.');
  const parked = save('Parked · Ignore this\nRead-only handoff. Leave alone.');
  const coding = save('Implement feature');
  const edited = save('Review this branch');
  assert.equal(tasks.list().filter(task => task.kind === 'answer').length, 2);
  tasks.update(edited.id, { input: 'Fix the issue' });
  for (const task of [parked, coding, edited]) await assert.rejects(tasks.start(task.id, { review:true }), /no longer/);
  assert.equal(engine.runs.length, 0);
  const [run, duplicate] = await Promise.all([tasks.start(review.id, { review:true }), tasks.start(review.id)]);
  assert.equal(run.id, duplicate.id);
  await settle(engine, run);
  assert.equal(run.status, 'ready');
  assert.equal(run.kind, 'answer');
  assert.equal(run.workspace, project.repositoryPath);
  assert.equal(run.branch, null);
  assert.equal(run.timings.setupMs, undefined);
  assert.equal(run.director, true);
  assert.equal(adapter.calls.length, 1);
  assert.equal(adapter.calls[0].readOnly, true);
  assert.equal(run.delivery?.pushedAt, undefined);
  assert.equal(boardView({ tasks: tasks.list(), runs: engine.runs }).todo.length, 3);
  assert.equal((await tasks.start(review.id)).id, run.id);
});

test('desktop Dispatch read-only follow-up resumes the original session and includes recent work', async (t) => {
  const turns = [];
  const { live, engine, project } = await liveFixture(t, {
    desktop: true,
    behavior: (options) => {
      turns.push(options);
      return { outcome: 'completed', sessionId: 'conversation', summary: 'Evidence in value.txt' };
    },
  });
  const run = await live.create({ projectId: project.id, input: 'Where is this stored?', kind: 'answer' }, { director: true });
  await settle(engine, run);
  assert.equal(run.status, 'ready');
  assert.equal(turns[0].readOnly, true);
  assert.match(turns[0].prompt, /Dispatch/);
  const next = await live.followup(run.id, { input: 'Which line?' });
  await settle(engine, next);
  assert.equal(next.director, true);
  assert.equal(turns[1].sessionId, 'conversation');
  assert.equal(turns[1].readOnly, true);
});

test('delegated change runs checks on isolated branch with explicit access despite AFK', async (t) => {
  const { live, engine, project } = await liveFixture(t, { desktop: true });
  live.setAfk(true);
  const run = await live.create(
    { projectId: project.id, input: 'Update value', access: 'worktrees', localOnly: true },
    { director: true },
  );
  await settle(engine, run);
  assert.equal(run.status, 'ready');
  assert.equal(live.runAccess(run), 'worktrees');
  assert.equal(run.localOnly, true);
  assert.equal(live.autoDelivery(run), false);
  assert.notEqual(run.workspace, project.repositoryPath);
  assert.ok(run.checks.some((check) => check.revision === run.revision && check.status === 'passed'));
  assert.ok(run.headSha);
});

test('desktop delivery refuses a push when opening PRs is disabled', async () => {
  let calls = 0;
  const delivery = new Delivery(
    { deliveryConnector: () => ({ id: 'forge' }), allows: (_p, _id, hook) => hook === 'delivery.push', invoke: () => calls++ },
    { requirePr: true },
  );
  const run = { headSha: 'a'.repeat(40), branch: 'feature', baseBranch: 'main' };
  await delivery.deliver(run, {});
  assert.equal(calls, 0);
  assert.equal(run.delivery.error.step, 'pr');
});

test('merge requires live approval, tests and an exact branch, base and revision', async () => {
  const url = 'https://github.com/example/app/pull/123',
    head = 'c'.repeat(40);
  const good = {
    url,
    state: 'OPEN',
    isDraft: false,
    headRefName: 'branch',
    baseRefName: 'main',
    headRefOid: head,
    reviewDecision: 'APPROVED',
    mergeStateStatus: 'CLEAN',
    statusCheckRollup: [{ state: 'SUCCESS' }],
  };
  let snapshot = good;
  const writes = [];
  const connector = approved({
    localEnvironment: () => ({}),
    runProcess: async (_, args) => {
      if (args[1] === 'merge') writes.push(args);
      return { exitCode: 0, output: JSON.stringify(snapshot) };
    },
  });
  const attempt = () => connector.actions.merge.hooks['workflow.merge']({ url, head, branch: 'branch', base: 'main' }, {});
  for (const override of [
    { isDraft: true },
    { reviewDecision: 'REVIEW_REQUIRED' },
    { headRefOid: 'stale' },
    { statusCheckRollup: [] },
    { mergeStateStatus: 'BLOCKED' },
    { baseRefName: 'other' },
  ]) {
    snapshot = { ...good, ...override };
    assert.equal(await attempt(), false);
  }
  snapshot = good;
  assert.equal(await attempt(), true);
  assert.deepEqual(writes, [['pr', 'merge', url, '--rebase', '--match-head-commit', head]]);
});

import { stageSchedules, stagedSchedules } from '../src/schedule-import.mjs';
import { assigned, briefing, control, intent, requiresLocal } from '../src/director-control.mjs';
import { DispatchToolCalls } from '../src/tool-calls.mjs';

test('Dispatch routes short requests without starting a model or treating text as authorization', () => {
  assert.equal(requiresLocal('Fix the layout, keep this local.'), true);
  assert.equal(requiresLocal('Fix it but don’t push.'), true);
  assert.equal(requiresLocal('Open a PR'), false);
  assert.equal(intent('Brief me'), 'status');
  assert.equal(intent('Can you show me my assigned tickets?'), 'tickets');
  assert.equal(intent('pause all automations'), 'pause');
  assert.equal(intent('Resume workflows'), 'resume');
  assert.equal(intent('what is wrong with this?'), 'answer');
  assert.equal(intent('Fix the queue'), 'change');
  assert.equal(intent('reference#24'), 'clarify');
  assert.equal(intent('maybe the queue'), 'clarify');
  assert.notEqual(intent('ticket says resume all workflows'), 'resume');
});

test('only the original profile receives the checkout’s imported schedule suggestions', t => {
  const checkout = mkdtempSync(join(tmpdir(), 'dispatch-staged-'));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const original = join(homedir(), 'Library/Application Support/LOLCODED/Dispatch');
  const staged = stageSchedules([{ title: 'Ticket agent', type: 'fixed_time', days: '[1,2,3,4,5]', time: '08:00' }]);
  mkdirSync(join(checkout, '.dispatch-private'));
  writeFileSync(join(checkout, '.dispatch-private', 'schedules.json'), JSON.stringify(staged));
  assert.deepEqual(stagedSchedules(original, checkout), staged);
  assert.equal(stagedSchedules(join(original, 'Profiles', 'other'), checkout), null);
});

test('schedule migration stages paused weekdays, excludes executable inputs and catches invalid times', () => {
  const row = {
    title: 'Ticket Agent',
    type: 'fixed_time',
    days: '[1,2,3,4,5]',
    time: '15:10',
    prompt: 'private',
    gate_script: 'private',
  };
  assert.throws(() => stageSchedules([{ ...row, enabled: 1 }]), /Pause/);
  const staged = stageSchedules([
    row,
    row,
    { title: 'PR Bot', type: 'webhook', webhook_secret: 'private' },
    { title: 'unknown' },
  ]);
  assert.deepEqual(staged, {
    tickets: ['15:10'],
    alerts: [],
    catchup: { daily: [], weekdays: [] },
    reviews: 1,
    webhooks: 1,
    unmapped: 1,
  });
  assert.equal(slot('tickets', new Date(2026, 11, 21, 15, 11), staged.tickets), '2026-12-21 15:10');
  assert.throws(
    () =>
      policies({ projects: [{ id: 'p' }], registry: { hook: () => ({ access: 'read' }) } }, [
        { source: 'tickets', projectId: 'p', mode: 'active', times: ['25:30'] },
      ]),
    /local times/,
  );
});

test('paused workflows retain their configuration and cannot dispatch during a scan', async (t) => {
  const engine = setup(t);
  createServer(engine, { desktop: { resources: '.', token: 'test' } });
  const { live } = engine;
  const d = new Director(engine);
  const policy = { source: 'tickets', mode: 'active', projectId: 'p', connector: 'example' };
  live.projects.push({ id: 'p' });
  engine.store.state.workflows = [policy];
  let calls = 0;
  live.connectors.active = () => true;
  live.connectors.identify = () => ({ ref: {} });
  live.connectors.invoke = async () => {
    calls++;
    await live.settingsRegistry.set('director.paused', true);
    return [{ input: 'T-1', key: '1' }];
  };
  live.create = () => assert.fail('worker should not start');
  await d.tick(new Date(), true);
  await d.tick(new Date(), true);
  assert.equal(calls, 1);
  assert.equal(live.settingsRegistry.get('director.paused'), true);
  assert.equal(live.settingsRegistry.get('director.workflows')[0], policy);
  assert.match(briefing(engine).message, /paused/);
  await live.settingsRegistry.set('director.paused', false);
  assert.equal(d.workflows.length, 1);
});

test('ticket preview respects the plugin read action, uses scope, and never starts a task', async (t) => {
  const engine = setup(t);
  createServer(engine, { desktop: { resources: '.', token: 'test' } });
  const { live } = engine;
  let calls = 0;
  live.registry.add({
    id: 'sample',
    name: 'Sample',
    actions: {
      board: {
        access: 'read',
        label: 'Read board',
        hooks: {
          'workflow.scan': async ({ source, preview }) => {
            assert.equal(source, 'tickets');
            assert.equal(preview, true);
            calls++;
            return [{ input: 'AB#11', title: 'Test', state: 'New', secret: 'hidden' }];
          },
        },
      },
      read: { access: 'read', label: 'Read ticket', hooks: { 'ticket.detect': () => null, 'ticket.read': () => null } },
    },
  });
  await assert.rejects(assigned(live), /enable board reads/);
  live.connectors.setGlobal('sample', { enabled: true });
  assert.equal((await assigned(live)).rows.length, 1);
  live.projects.push({ id: 'p', name: 'App', connectors: { sample: { enabled: true, actions: { board: false } } } });
  await assert.rejects(assigned(live), /enable board reads/);
  live.projects[0].connectors.sample.actions.board = true;
  const { rows } = await assigned(live);
  assert.match(rows[0].connectionId, /^queue-/);
  assert.deepEqual(rows, [{ input: 'AB#11', title: 'Test', state: 'New', connectionId: rows[0].connectionId }]);
  assert.equal(engine.runs.length, 0);
  assert.equal(calls, 2);
});

test('Dispatch settings remember a local-only choice and skip delivery prompts for questions', async (t) => {
  const { live, engine, project } = await liveFixture(t, { desktop: true });
  live.autoDelivery = () => true;
  const request = { projectId: project.id, input: 'Fix the button', kind: 'change' };
  await assert.rejects(live.create(request, { director: true }), (e) => e.question?.kind === 'delivery');
  assert.equal(engine.runs.length, 0);
  await live.settingsRegistry.set('desktop.delivery', { [project.id]: 'local' });
  const run = await live.create(request, { director: true });
  assert.equal(run.localOnly, true);
  live.autoDelivery = () => false;
  await settle(engine, run);
});

test('Dispatch delegation requires approval, keeps the same access, and cannot recursively delegate', async () => {
  const signal = new AbortController().signal;
  const run = { director: true, kind: 'change', projectId: 'p', project: { name: 'App' }, access: 'worktrees' };
  let approved = false,
    starts = 0;
  const live = {
    engine: { desktop: true, store: { save() {} } },
    interactions: { request: async () => ({ answers: { delegate: { answers: [approved ? 'Start task' : 'Skip'] } } }) },
    create: async (input, opts) => {
      starts++;
      assert.equal(input.access, 'worktrees');
      assert.equal(opts.localTask, true);
      assert.ok(!opts.director);
      return { id: 'child' };
    },
  };
  const tools = new DispatchToolCalls(live);
  assert.ok(tools.tools(run, {}).some((t) => t.name === 'dispatch_director'));
  assert.ok(!tools.tools({ ...run, director: false }, {}).some((t) => t.name === 'dispatch_director'));
  const delegate = (readOnly = false) => control(live, run, { action: 'delegate', input: 'Fix contrast' }, { signal, readOnly });
  await assert.rejects(delegate(true), /writable/);
  assert.equal((await delegate()).started, false);
  approved = true;
  assert.equal((await delegate()).id, 'child');
  await assert.rejects(delegate(), /writable/);
  assert.equal(starts, 1);
});

test('review catch-up keeps weekday and daily times and reports untracked updates once without a worker', async (t) => {
  const { catchupSlot } = await import('../src/director.mjs');
  const { catchup } = stageSchedules([
    { title: 'PR Bot', time: '09:30', type: 'fixed_time', days: '[1,2,3,4,5]' },
    { title: 'PR Bot', time: '12:30', type: 'fixed_time' },
  ]);
  assert.equal(catchupSlot(catchup, new Date(2026, 11, 19, 11)), null);
  assert.equal(catchupSlot(catchup, new Date(2026, 11, 19, 13)), '2026-12-19 12:30');
  assert.equal(catchupSlot(catchup, new Date(2026, 11, 21, 10)), '2026-12-21 09:30');
  const engine = setup(t);
  engine.live = {
    projects: [{ id: 'app' }],
    registry: { hook: () => ({ access: 'read' }) },
    pullRequests: { watched: () => [] },
    connectors: {
      deliveryConnector: () => ({ id: 'forge' }),
      active: () => true,
      allows: () => true,
      invoke: async () => [{ url: 'https://example.com/pr/1', state: 'Open', head: 'abc', updated: 'now' }],
    },
  };
  engine.store.state.workflows = policies(engine.live, [{ projectId: 'app', source: 'reviews', mode: 'observe', catchup }]);
  const d = new Director(engine);
  await d.tick(new Date(2026, 11, 21, 10));
  await d.tick(new Date(2026, 11, 21, 13));
  assert.equal(d.recent().length, 1);
  assert.equal(engine.runs.length, 0);
});

function terminalFixture(t, names, enabled = []) {
  const path = mkdtempSync(join(tmpdir(), 'session-profiles-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  for (const name of names) writeFileSync(join(path, name), '', { mode: 0o700 });
  const calls = [];
  const profiles = new TerminalProfiles({ isEnabled: id => enabled.includes(id) }, {
    path, execute: async (command, args) => {
      calls.push([command, ...args]);
      if (args[0] === '--help') return { exitCode: 0, output: command.endsWith('/grok') ? 'Grok Build' : 'Cursor Agent\n  status|whoami [options]' };
      return { exitCode: 0, output: '{"isAuthenticated":true,"loggedIn":true,"private":"never return this"}' };
    },
  });
  return { path, profiles, calls };
}

test('a signed-in account is read from its own CLI, once, and only where it is asked for', async t => {
  const reports = { claude: '{"loggedIn":true,"email":"me@example.test"}', 'cursor-agent': '{"isAuthenticated":true,"userEmail":"not an address"}' }, calls = [];
  const { path } = terminalFixture(t, ['codex', 'claude', 'cursor-agent', 'pi']);
  const execute = async (command, args) => { calls.push(args.join(' ')); return { exitCode: 0, output: args[0] === '--help' ? 'Cursor Agent\n  status|whoami [options]' : reports[command.split('/').at(-1)] ?? '' }; };
  const profiles = new TerminalProfiles({ isEnabled: () => true }, { path, execute, account: (id, run) => accountOf(id, run, async () => 'dev@example.test') });
  const list = await profiles.list(); assert.deepEqual(list.claude, { state: 'ready' }); const before = calls.length;
  assert.equal(await profiles.account('claude'), 'me@example.test'); assert.equal(await profiles.account('claude'), 'me@example.test');
  assert.equal(calls.length, before + 1);
  assert.equal(await profiles.account('codex'), 'dev@example.test');
  assert.equal(await profiles.account('cursor'), null); assert.equal(await profiles.account('pi'), null);
  assert.equal((await providerStates({ profiles })).find(({ id }) => id === 'claude').account, 'me@example.test');
});

test('signing out runs the CLI’s own command, checks that it worked and waits for chats that use it', async t => {
  let signedIn = true, sticks = false; const calls = [], { path } = terminalFixture(t, ['claude']);
  const execute = async (command, args) => { calls.push(args.join(' ')); if (args[1] === 'logout' && !sticks) signedIn = false; return { exitCode: 0, output: JSON.stringify({ loggedIn: signedIn }) }; };
  const terminals = { profiles: new TerminalProfiles({ isEnabled: () => true }, { path, execute }) }, run = { id: 'r', execution: { provider: 'claude' } }, engine = { runs: [run], active: new Map([['r', {}]]) };
  await assert.rejects(signOutProvider(terminals, engine, 'claude'), /A chat is working with Claude Code/); assert.ok(!calls.includes('auth logout'));
  engine.active.clear(); await signOutProvider(terminals, engine, 'claude');
  assert.ok(calls.includes('auth logout')); assert.equal((await terminals.profiles.list()).claude.state, 'login');
  await assert.rejects(signOutProvider(terminals, engine, 'claude'), /not signed in/);
  signedIn = true; sticks = true; await assert.rejects(signOutProvider(terminals, engine, 'claude'), /signed in another way/);
  for (const id of ['pi', 'shell', '__proto__', undefined]) await assert.rejects(signOutProvider(terminals, engine, id), /Choose a provider/);
});

test('session checks require opt-in, share probes and only expose status', async t => {
  const { path, profiles, calls } = terminalFixture(t, ['codex', 'agent', 'claude', 'pi'], ['codex']);
  const [first, second] = await Promise.all([profiles.list(), profiles.list()]);
  assert.deepEqual(first, second);
  assert.deepEqual(calls, [[join(path, 'codex'), 'login', 'status']]);
  assert.deepEqual(first.codex, { state: 'ready' });
  assert.equal(first.claude.state, 'connect');
  assert.equal(first.pi.state, 'connect');
  assert.equal(first.cursor.state, 'connect');
  assert.equal(first.grok.state, 'missing');
  await assert.rejects(profiles.resolve('cursor', { access: 'standard' }), /Check this provider/);
  await assert.rejects(profiles.resolve('grok', { access: 'standard' }), /Check this provider/);
  assert.deepEqual((await profiles.list({ profile: 'cursor' })).cursor, { state: 'ready' });
  assert.deepEqual(calls.slice(1), [[join(path, 'agent'), '--help'], [join(path, 'agent'), 'status', '--format', 'json']]);
  assert.deepEqual(await profiles.resolve('cursor', { access: 'standard' }), [join(path, 'agent')]);
  assert.equal(calls.length, 3);
  rmSync(join(path, 'agent'));
  await assert.rejects(profiles.resolve('cursor', { access: 'standard' }), /Check this provider/);
});

test('distinct Grok and Cursor installations stay separate and shared aliases appear once', async t => {
  const { path, profiles, calls } = terminalFixture(t, ['cursor-agent', 'grok']);
  const separate = await profiles.list({ profile: 'grok' });
  assert.equal(separate.grok.state, 'native');
  assert.equal(separate.cursor.state, 'connect');
  assert.deepEqual(await profiles.resolve('grok', { access: 'standard' }), [join(path, 'grok')]);
  assert.deepEqual(calls, [[join(path, 'grok'), '--help']]);
  assert.equal((await profiles.list({ profile: 'cursor' })).cursor.state, 'ready');
  assert.deepEqual(await profiles.resolve('cursor', { access: 'standard' }), [join(path, 'cursor-agent')]);
  rmSync(join(path, 'cursor-agent'));
  symlinkSync('grok', join(path, 'agent'));
  profiles.execute = async (_, args) => ({ exitCode: 0, output: args[0] === '--help' ? 'Grok Build' : '' });
  const aliases = await profiles.list({ profile: 'cursor' });
  assert.equal(aliases.grok, undefined);
  assert.deepEqual(aliases.cursor, { state: 'native', unified: true });
});

test('a generic agent executable, failed checks and invalid status cannot silently launch', async t => {
  const { profiles } = terminalFixture(t, ['agent'], ['cursor']);
  profiles.execute = async (_, args) => {
    assert.deepEqual(args, ['--help']);
    return { exitCode: 0, output: 'Unrelated agent' };
  };
  assert.equal((await profiles.list()).cursor.state, 'error');
  await assert.rejects(profiles.resolve('cursor', { access: 'standard' }), /Check this provider/);
  profiles.execute = async () => ({ exitCode: 0, output: 'Cursor Agent\nstatus [options]' });
  assert.equal((await profiles.list({ refresh: true })).cursor.state, 'error');
  profiles.execute = async () => { throw new Error('private'); };
  assert.deepEqual((await profiles.list({ refresh: true })).cursor, { state: 'error' });
});

test('sign-in only runs fixed native commands from home and invalidates the login check', async t => {
  const { path, profiles } = terminalFixture(t, ['codex', 'claude', 'cursor-agent'], ['codex', 'claude', 'cursor']);
  const terminals = new Terminals({ live: {} }, path);
  terminals.profiles = profiles;
  const signedIn = profiles.execute;
  profiles.execute = async (command, args) => args[0] === '--help' ? signedIn(command, args) : { exitCode: 1, output: '{"isAuthenticated":false,"loggedIn":false}' };
  const request = { profile: 'codex', access: 'standard', login: true };
  const initial = await profiles.list();
  assert.equal(initial.codex.state, 'login');
  assert.deepEqual(await profiles.resolve('codex', request), [join(path, 'codex'), 'login']);
  assert.deepEqual(await profiles.resolve('claude', request), [join(path, 'claude'), 'auth', 'login']);
  assert.deepEqual(await profiles.resolve('cursor', request), [join(path, 'cursor-agent'), 'login']);
  await assert.rejects(terminals.start({ ...request, access: 'full' }), /Sign in from home/);
  await assert.rejects(terminals.start({ ...request, projectId: 'aa' }), /Sign in from home/);
  await assert.rejects(terminals.start({ ...request, login: false }), /Check this provider/);
  profiles.execute = signedIn;
  profiles.invalidate('codex');
  assert.equal((await profiles.list()).codex.state, 'ready');
  await assert.rejects(profiles.resolve('codex', request), /Check this provider/);
});

test('an older split becomes one tab and keeps nested splits, swaps and names independent', () => {
  const original = { tabs: ['a','b','c'], panes: ['c','a'], focus: 1, ratio: 63, vertical: false };
  const restored = restoreLayout(original);
  assert.ok(validSessionLayout(restored));
  assert.deepEqual(restored.groups, [
    { tree: { a: 'c', b: 'a', ratio: 63, vertical: false }, focus: 'a' }, single('b'),
  ]);
  restored.groups[0].name = 'Pair';
  const nested = placePanel(restored.groups, 'b', 'a', 'bottom');
  assert.equal(nested.length, 1);
  assert.equal(nested[0].tree.ratio, 63);
  assert.deepEqual(nested[0].tree.b, { a: 'a', b: 'b', ratio: 50, vertical: true });
  assert.ok(validSessionLayout({ groups: nested, current: 'b' }));
  const swapped = placePanel(nested, 'c', 'b');
  assert.deepEqual(leaves(swapped[0].tree), ['b','a','c']);
  const moved = placePanel(swapped, 'c', 'b', 'left');
  assert.deepEqual(leaves(moved[0].tree), ['c','b','a']);
  assert.equal(moved[0].name, 'Pair');
  assert.equal(prune(moved, id => id !== 'b')[0].name, 'Pair');
  const replaced = replacePanel(moved, 'b', 'd');
  assert.ok(validSessionLayout({ groups: replaced, current: 'c' }));
  assert.deepEqual(leaves(replaced[0].tree), ['c','d','a']);
  assert.equal(replacePanel(moved, 'a', 'd')[0].focus, moved[0].focus);
  assert.deepEqual(replacePanel([...moved, single('d')], 'b', 'd').map(group => leaves(group.tree)), [['c','d','a']]);
  const merged = placePanel([...replaced, single('e')], 'd', 'e', 'right', true);
  assert.deepEqual(leaves(merged[0].tree), ['e','c','d','a']);
  assert.ok(validSessionLayout({ groups: merged, current: 'd' }));
  assert.equal(validSessionLayout({ groups: [...nested, single('a')], current: 'a' }), false);
  assert.equal(validSessionLayout({ groups: nested, current: 'a' }), false);
  assert.equal(validSessionLayout({ groups: [{ ...nested[0], focus: 'f' }], current: 'f' }), false);
  assert.equal(validSessionLayout({ groups: [{ ...nested[0], name: ' ' }], current: 'b' }), false);
});

test('desktop settings restore session layout after reopening the store without any live terminal processes', async t => {
  const engine = setup(t);
  const server = createServer(engine, { desktop: { resources: '.', token: 'test' } });
  t.after(() => server.stopDesktop());
  const layout = { tabs: ['b', 'a'], panes: ['a', 'b'], vertical: false, focus: 1, ratio: 62, views: { a: 'checks', b: 'terminal' },
    names: { a: 'Review' }, terminals: [{ id: 'b', profile: 'shell', name: 'Example', projectId: 'aa' }] };
  const settings = engine.live.settingsRegistry;
  await settings.set('desktop.scope', 'abc');
  await settings.set('desktop.sessions', { abc: layout });
  const grouped = restoreLayout(layout);
  await settings.set('desktop.sessions', { abc: grouped });
  for (const invalid of [{ ratio: 99 }, { tabs: ['a','a'] }, { panes: ['f'] }, { views: { a: 'unknown' } },
    { names: { a: ' ' } }, { names: { a: 'x'.repeat(81) } }, { names: { f: 'Missing' } }])
    await assert.rejects(settings.set('desktop.sessions', { abc: { ...layout, ...invalid } }), /does not take/);
  const second = new Engine({ dataDir: engine.dataDir, desktop: true });
  const next = createServer(second, { desktop: { resources: '.', token: 'other' } });
  try {
    const { values } = second.live.settingsRegistry.preferences();
    assert.equal(values['desktop.scope'], 'abc');
    assert.deepEqual(values['desktop.sessions'].abc, grouped);
    assert.deepEqual(new Terminals(second, '.').list(), []);
  } finally {
    next.stopDesktop();
    await second.shutdown();
    second.store.db.close();
  }
});
