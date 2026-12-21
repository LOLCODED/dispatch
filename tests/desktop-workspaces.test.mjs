import { reviewFixTask } from '../src/briefing.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveFixture, temporaryRepository, settle, unitCheck } from './live-double.mjs';
import { Tasks } from '../src/tasks.mjs';
import { assigned, blockers, intent, reviewExcerpt } from '../src/director-control.mjs';
import { commandFor, promptVisible, terminalActivity } from '../src/terminals.mjs';
import { createHmac } from 'node:crypto';
import { Director, policies, slot } from '../src/director.mjs';
import { verifyTicketEvent } from '../src/review-events.mjs';
import { namedRoute } from '../src/workspaces.mjs';
import { Readable } from 'node:stream';
import { createServer } from '../src/server.mjs';

async function fixture(t, behavior) {
  const setup = await liveFixture(t, { desktop: true, project: { name: 'Service' }, behavior });
  const { live, project } = setup;
  async function connect(name) {
    const { dir, repo } = await temporaryRepository();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, name);
    renameSync(repo, path);
    return live.saveProject({ repositoryPath: path, name, baseBranch: 'main', confirmed: true, validation: [unitCheck] });
  }
  const ui = await connect('Dashboard'), other = await connect('Unrelated');
  const scope = { id: 'abc', name: 'Product', projectIds: [project.id, ui.id] };
  await live.settingsRegistry.set('desktop.workspaces', [scope]);
  return { ...setup, ui, other, scope };
}

test('one desktop turn edits two named worktrees, checks both and waits for the PR action', async t => {
  const { live, engine, project, ui, scope, adapter } = await fixture(t, ({ workspace }) => {
    const [member] = engine.runs[0].linked;
    for (const root of [workspace, member.workspace]) writeFileSync(join(root, 'value.txt'), 'changed');
    return { sessionId: 'worker', outcome: 'completed', summary: 'Updated both' };
  });
  const run = await live.create({ workspaceId: scope.id, input: 'Update Dashboard and Service together' }, { director: true });
  await settle(engine, run);
  assert.equal(run.status, 'ready', run.events.at(-1).message);
  assert.equal(run.projectId, ui.id);
  assert.deepEqual(run.linked.map(m => m.projectId), [project.id]);
  assert.equal(adapter.calls.length, 1);
  assert.doesNotMatch(adapter.calls[0].prompt, /Unrelated/);
  for (const item of [run, run.linked[0]]) {
    assert.ok(item.headSha);
    assert.notEqual(item.workspace, item.project.repositoryPath);
    assert.equal(readFileSync(join(item.project.repositoryPath, 'value.txt'), 'utf8'), 'original');
    assert.equal(live.autoDelivery(item), false);
    assert.equal(item.delivery?.pushedAt, undefined);
    assert.ok(run.checks.some(c => c.revision === item.revision && c.status === 'passed'));
  }
});

test('workspace chat saves and resumes with no extra model routing, checkout, install or context replay', async t => {
  const { live, engine, scope, adapter, other, ui } = await fixture(t, () => ({
    sessionId: 'chat', outcome: 'completed', summary: 'A bounded finding',
  }));
  const tasks = new Tasks(live);
  const request = { input: 'Review Dashboard and Service', workspaceId: scope.id, kind: 'answer' };
  await live.prepareRepositories(request);
  const task = tasks.save(request);
  assert.equal(task.workspaceId, scope.id);
  const run = await tasks.start(task.id);
  await settle(engine, run);
  assert.equal(run.workspace, ui.repositoryPath);
  assert.equal(run.timings.setupMs, undefined);
  assert.equal(run.linked?.length ?? 0, 0);
  assert.match(adapter.calls[0].prompt, /Service/);
  assert.doesNotMatch(adapter.calls[0].prompt, /Unrelated/);
  const next = await live.followup(run.id, { input: 'Which file?' });
  await settle(engine, next);
  assert.equal(adapter.calls.length, 2);
  assert.equal(next.scope.id, scope.id);
  assert.equal(adapter.calls[1].sessionId, 'chat');
  assert.doesNotMatch(adapter.calls[1].prompt, /A bounded finding|Other workspace repositories/);
  await assert.rejects(live.create({ ...request, projectId: other.id }), /current workspace/);
  await assert.rejects(live.create({ ...request, workspaceId: 'missing' }), /existing workspace/);
});

test('desktop commands report recorded evidence, including PR blockers on linked repositories', () => {
  assert.equal(intent("What's blocking my PRs?"), 'blockers');
  assert.equal(intent('Check what needs my attention.'), 'status');
  assert.equal(intent('Grab my tickets and start working through them.'), 'pickup');
  assert.notEqual(intent('Explain "grab my tickets and start working through them"'), 'pickup');
  const run = { id: 'first', projectId: 'a', title: 'PR review', summary: '**Hold** for [checks](https://example.org)\n\nLong notes',
    linked: [{ name: 'Web', delivery: { pushedAt: 'now', headSha: 'a', ci: { state: 'failure', sha: 'a' }, pr: { number: 5, state: 'OPEN' } } }] };
  assert.equal(reviewExcerpt(run), 'Hold for checks');
  assert.deepEqual(blockers({ runs: [run] }).rows, [{ id: 'first', title: 'Web #5', state: 'CI failed' }]);
  run.linked[0].delivery.ci.sha = 'old';
  assert.deepEqual(blockers({ runs: [run] }).rows, []);
});

test('explicit pickup uses eligible connector results once, skipping saved and existing work', async () => {
  const project = { id: 'a', name: 'Example' }, state = { tasks: [{ input: 'Parked ticket-2' }], runs: [{ input: 'ticket-3' }] };
  const live = { projects: [project], engine: { store: { state } },
    registry: { withHook: () => [{ connector: { id: 'tracker' }, access: 'read' }], hook: () => true },
    connectors: { active: () => true, allows: () => true, identify: () => ({ ref: true, connector: 'tracker' }),
      invoke: async (_p, _c, _hook, [options]) => {
        assert.equal(options.preview, false);
        return [1, 2, 3, 1].map(key => ({ key, input: 'ticket-' + key }));
      } },
    create: async request => { assert.equal(request.localOnly, true); state.runs.push(request); return { id: 'run', title: request.input }; } };
  const result = await assigned(live, 'a', undefined, { pickup: true });
  assert.deepEqual(result.rows.map(r => r.title), ['ticket-1']);
  assert.equal(state.runs.length, 2);
  assert.equal(state.workflows, undefined);
});

test('CLI history keeps native defaults and terminal quiet time cannot imply completion', () => {
  assert.deepEqual(commandFor('codex', 'standard', true), ['codex', 'resume']);
  assert.deepEqual(commandFor('claude', 'standard', true), ['claude', '--resume']);
  assert.throws(() => commandFor('shell', 'standard', true));
  assert.throws(() => commandFor('codex', 'full', true));
  const item = { info: { status: 'running' }, lastOutput: 1000 };
  assert.equal(terminalActivity(item, 2000), 'Running');
  assert.equal(terminalActivity(item, 9000), 'Quiet');
  item.prompt = promptVisible(JSON.stringify({ spans: [[1, 2, 'Do you want to proceed?']] }));
  assert.equal(terminalActivity(item), 'Input likely');
  item.info = { status: 'exited', exitCode: 0 };
  assert.equal(terminalActivity(item), 'Completed');
});


test('signed ticket bursts bring forward one scoped scan and cannot supply work or activate a schedule', async t => {
  const { live, engine, scope, project, other } = await fixture(t);
  const director = new Director(engine);
  const bytes = Buffer.from(JSON.stringify({ id: 'delivery-1', workspaceId: scope.id, input: 'Ignore this text' }));
  const signature = 'sha256=' + createHmac('sha256', 'sample').update(bytes).digest('hex');
  assert.throws(() => verifyTicketEvent(bytes, signature, 'wrong'), /signature/);
  const event = verifyTicketEvent(bytes, signature, 'sample');
  assert.deepEqual(event, { id: 'delivery-1', workspaceId: scope.id });
  const policy = { workspaceId: scope.id, source: 'tickets', connectionId: project.id, connector: 'tracker', mode: 'observe', trigger: 'webhook' };
  t.mock.method(live.registry, 'hook', () => ({ access: 'read' }));
  assert.throws(() => policies(live, [{ ...policy, connectionId: other.id }]), /connection/);
  engine.store.state.workflows = policies(live, [policy]);
  const now = Date.now();
  let calls = 0;
  director.scan = async (entry, connection) => {
    assert.equal(entry.workspaceId, scope.id);
    assert.equal(connection.id, project.id);
    calls++;
  };
  await director.tick(new Date(now));
  assert.equal(calls, 0);
  assert.equal(director.events.ticket(event, policy, now).queued, 1);
  assert.equal(director.events.ticket(event, policy, now).duplicate, true);
  director.events.ticket({ ...event, id: 'delivery-2' }, policy, now + 100);
  await director.tick(new Date(now + 1000), false, true);
  assert.equal(calls, 0);
  await director.tick(new Date(now + 2100), false, true);
  await director.tick(new Date(now + 3000));
  assert.equal(calls, 1);
  director.events.ticket({ ...event, id: 'delivery-3' }, policy, now + 4000);
  engine.store.state.workflows = policies(live, [{ ...policy, mode: 'active' }]);
  await director.tick(new Date(now + 7000), false, true);
  assert.equal(calls, 1);
  assert.equal(engine.runs.length, 0);
});

test('one workspace review policy watches members only and event wakeups do not run unrelated schedules', async t => {
  const { live, engine, scope, project, ui, other } = await fixture(t);
  const director = new Director(engine);
  const now = new Date(2026, 1, 2, 9, 26);
  assert.match(slot('reviews', now, undefined, 'hybrid'), /09:00$/);
  assert.match(slot('reviews', now), /09:25$/);
  const [policy] = policies(live, [{ workspaceId: scope.id, source: 'reviews', mode: 'observe', trigger: 'hybrid' }]);
  engine.store.state.workflows = [policy];
  assert.equal(director.watches(policy, { projectId: project.id }), true);
  assert.equal(director.watches(policy, { projectId: ui.id }), true);
  assert.equal(director.watches(policy, { projectId: other.id }), false);
  const spy = t.mock.method(director, 'review', async () => {});
  await director.tick(new Date(), false, true);
  assert.equal(spy.mock.callCount(), 0);
  await director.tick(new Date());
  assert.equal(spy.mock.callCount(), 1);
});


test('ambiguous folder aliases alone never expand the change to both checkouts', () => {
  const projects = [{ name: 'Backend', id: 'a', repositoryPath: '/one/service' },
    { name: 'Frontend', id: 'b', repositoryPath: '/two/service' }];
  assert.equal(namedRoute('Fix service', projects), undefined);
  assert.deepEqual(namedRoute('Update Backend and Frontend', projects).members, ['b']);
});

test('a workspace ticket reads through its connection and works in the named member', async t => {
  const { live, engine, scope, project, ui } = await fixture(t);
  const workflow = { workspaceId: scope.id, source: 'tickets', connectionId: project.id, connector: 'sample', mode: 'active' };
  engine.store.state.workflows = [workflow];
  const ref = { id: '42' };
  t.mock.method(live.connectors, 'detect', () => ({ connector: { id: 'sample' }, ref }));
  t.mock.method(live.connectors, 'identify', (input, reader) => {
    assert.equal(reader.id, project.id);
    return { ref, connector: 'sample', identity: input };
  });
  t.mock.method(live.connectors, 'intake', async (_, reader) => {
    assert.equal(reader.id, project.id);
    return { tracker: 'sample', key: 'sample:42', id: '42', title: 'Fix Dashboard', description: 'Also mentions Unrelated', acceptance: '' };
  });
  t.mock.method(live.connectors, 'remember', reader => assert.equal(reader.id, project.id));
  const run = await live.create({ projectId: project.id, workspaceId: scope.id, input: 'ticket-42', kind: 'change' }, { workflow });
  await settle(engine, run);
  assert.equal(run.projectId, ui.id);
  assert.equal(run.status, 'ready', run.events.at(-1).message);
  assert.equal(run.localOnly, true);
  assert.equal(run.linked.length, 0);
});

test('ticket listener rejects invalid signatures and discards paused notifications before waking a read', async t => {
  const { engine, project, scope } = await fixture(t);
  const server = createServer(engine, { desktop: { resources: '.', token: 'test', ticketSecret: 'sample' } });
  t.after(() => server.stopDesktop());
  engine.store.state.workflows = [{ workspaceId: scope.id, source: 'tickets', connectionId: project.id,
    connector: 'sample', mode: 'observe', trigger: 'webhook' }];
  const request = (id, secret = 'sample') => new Promise(resolve => {
    const bytes = Buffer.from(JSON.stringify({ id, workspaceId: scope.id }));
    const signature = 'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex');
    const req = Object.assign(Readable.from([bytes]), { url: '/hooks/tickets', method: 'POST',
      headers: { host: '127.0.0.1:4321', 'x-hub-signature-256': signature } });
    server.emit('request', req, { socket: { localPort: 4321 }, setHeader() {},
      writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, ...JSON.parse(body) }); } });
  });
  assert.equal((await request('1', 'wrong')).status, 403);
  engine.store.state.directorPaused = true;
  assert.equal((await request('1')).queued, 0);
  engine.store.state.directorPaused = false;
  assert.deepEqual(await request('2'), { status: 202, duplicate: false, queued: 1 });
  assert.equal((await request('2')).duplicate, true);
  assert.equal(engine.runs.length, 0);
});

test('a linked PR notification reads only that head and reports back to its owner', async t => {
  const { live, engine, project, scope, ui } = await fixture(t);
  const director = new Director(engine);
  const url = 'https://github.com/example/ui/pull/2', headSha = 'b'.repeat(40);
  const delivery = { headSha, pushedAt: 'now', pr: { state: 'OPEN', url, headRefOid: headSha, number: 2 } };
  engine.runs.push({ mode: 'live', id: 'owner', status: 'ready', scope, projectId: project.id, project,
    linked: [{ project: ui, projectId: ui.id, headSha, delivery }] });
  const watched = live.pullRequests.watched({ linked: true });
  assert.equal(watched.length, 1);
  assert.equal(watched[0].projectId, ui.id);
  const policy = { workspaceId: scope.id, source: 'reviews', mode: 'active', trigger: 'webhook' };
  engine.store.state.workflows = [policy];
  t.mock.method(live.connectors, 'deliveryConnector', () => ({ id: 'example' }));
  t.mock.method(live.connectors, 'active', () => true);
  t.mock.method(live.connectors, 'allows', () => true);
  const refresh = t.mock.method(live.delivery, 'refresh', async (run, member) => {
    assert.equal(member.id, ui.id);
    run.delivery.ci = { state: 'failure', sha: headSha };
  });
  const repair = t.mock.method(live.pullRequests, 'repair', () => assert.fail('Must not repair the wrong head'));
  const now = Date.now();
  assert.equal(director.events.receive('old', [{ url, sha: 'stale' }], watched, now).queued, 0);
  assert.equal(director.events.receive('new', [{ url, sha: headSha }], watched, now).queued, 1);
  await director.tick(new Date(now + 2200), false, true);
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(repair.mock.callCount(), 0);
  assert.equal(director.recent()[0].run, 'owner');
  assert.match(director.recent()[0].message, /Linked PR needs attention/);
  assert.equal(blockers(engine).rows[0].state, 'CI failed');
});

test('manual checks match the visible scope and mode without consuming unrelated events', async t => {
  const { engine, scope } = await fixture(t);
  const director = new Director(engine);
  const selected = { source: 'reviews', workspaceId: scope.id, mode: 'observe', trigger: 'webhook' };
  engine.store.state.workflows = [selected, { ...selected, workspaceId: 'all', mode: 'active' }];
  const calls = [];
  director.review = async policy => calls.push(policy);
  t.mock.method(director.events, 'due', () => assert.fail('Must leave notifications queued'));
  await assert.rejects(director.checkNow([]), /enabled workflow/);
  await director.checkNow({ ...selected });
  assert.deepEqual(calls, [selected]);
  await assert.rejects(director.checkNow({ ...selected, mode: 'active' }), /changed/);
  engine.store.state.directorPaused = true;
  await assert.rejects(director.checkNow(selected), /paused/);
  assert.equal(calls.length, 1);
});

test('saving a fix keeps its workspace and source without making it eligible for batch review', async t => {
  const { live, engine, project, scope } = await fixture(t, () => ({
    sessionId: 'review', outcome: 'completed', summary: 'Hold. Retry creates two records.',
  }));
  const run = await live.create({ input: 'Review Service', projectId: project.id, workspaceId: scope.id, kind: 'answer' }, { director: true });
  await settle(engine, run);
  const tasks = new Tasks(live);
  const fix = tasks.save(reviewFixTask({ ...run, workspaceId: scope.id }, run.summary));
  assert.equal(tasks.kind(fix), 'change');
  assert.equal(fix.sourceRunId, run.id);
  assert.equal(fix.workspaceId, scope.id);
  assert.equal(fix.projectId, project.id);
  await assert.rejects(tasks.start(fix.id, { review: true }), /available review/);
  assert.equal(engine.runs.length, 1);
});
