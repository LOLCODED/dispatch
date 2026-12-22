import assert from 'node:assert/strict';
import test from 'node:test';
import { connectorApi } from '../src/connectors/api.mjs';
import { ConnectorRegistry } from '../src/connectors/registry.mjs';
import { ConnectorService } from '../src/connectors/service.mjs';
import { isTicketMove } from '../src/ticket-move.mjs';
import { ticketMove } from '../src/ticket-move-service.mjs';
import { assigned } from '../src/director-control.mjs';
import { InputError } from '../src/engine.mjs';
import { ticketCatalog } from '../src/ticket-sources.mjs';

const move = 'Can you look at the board under me and see last weeks sprint for all the stuff in “New” and move it to the current sprint?';
const ticket = { input: 'https://board.example/items/23', title: '#23 Update docs', state: 'New' };
const result = { action: 'iteration', message: 'One match.', sprint: 'sprint-1', rows: [ticket] };
const first = { ...ticket, id: 23, revision: 3 };
const second = { input: 'https://board.example/items/24', title: '#24 Update tests', state: 'New', id: 24, revision: 6 };
const plan = { ...result, destination: 'sprint-2', destinationLabel: 'Sprint 2', rows: [first] };
const previewMove = live => assigned(live, undefined, undefined, { move });
const confirmed = ({ id, revision }) => ({ id, revision: revision + 1, destination: 'Docs\\Sprint 2' });

function fixture({ preview = () => result, access = 'read', write = confirmed } = {}) {
  const calls = [], writes = [], settings = [];
  const unexpected = () => assert.fail('Unexpected ticket intake, scan, move or save');
  const connector = {
    id: 'tracker', name: 'Tracker',
    settings: { team: { type: 'string', queue: true, label: 'Team' } },
    ui: { queue: { title: 'Tickets', kind: 'workspace', html: '<main/>', actions: ['list', 'iteration', 'state'], intake: true, requires: 'list' } },
    actions: {
      list: { access, label: 'Read board', ui: { load: unexpected }, hooks: {
        'workflow.scan': unexpected,
        'ticket.previewMove': async (args, ctx) => {
          calls.push({ input: args.input, team: ctx.settings.team, signal: ctx.signal });
          return structuredClone(await preview());
        },
      } },
      read: { access: 'read', label: 'Read tickets', hooks: {
        'ticket.detect': input => {
          const row = [first, second].find(row => row.input === input);
          return row && { id: String(row.id) };
        }, 'ticket.read': unexpected,
      } },
      iteration: { label: 'Change iteration', access: 'write', ui: { move(args, ctx) {
        writes.push({ args, projectId: ctx.projectId, batch: typeof ctx.batch === 'object' && Object.isFrozen(ctx.batch) });
        return write(args, ctx);
      } } },
      state: { label: 'Change state', access: 'write', ui: { move: unexpected } },
    },
  };
  const registry = new ConnectorRegistry([connector]);
  const store = { state: { connectorSettings: {} }, save: unexpected };
  const projects = [{ id: 'a', name: 'Docs', connectors: { tracker: { enabled: true, settings: { team: 'Docs' }, actions: {} } } }];
  const connectors = new ConnectorService({ registry, store, projects: () => projects });
  const live = { registry, connectors, projects, router: { saved: projects }, engine: { desktop: true, store }, create: unexpected,
    setConnector(id, change) {
      settings.push({ id, change });
      const project = projects.find(item => item.id === id);
      Object.assign(project.connectors.tracker.actions, change.tracker.actions);
      return project;
    },
  };
  return { live, calls, writes, settings, connector, projects, config: projects[0].connectors.tracker };
}

test('recognizes direct ticket move requests without hijacking ordinary engineering questions', () => {
  for (const input of [move, 'Please move my new tickets from last sprint to this sprint.',
    'Move work item 23 into In Progress', 'Can you move tickets to Done?', 'Move #23 to the next iteration']) {
    assert.equal(isTicketMove(input), true, input);
  }
  for (const input of [null, 'Show my tickets', 'How can I move tickets to the next sprint?',
    'Move the ticket button to the toolbar', 'Do not move any tickets to Done', 'Move files to the ticket folder',
    'Build a workflow to move tickets to a sprint', 'Explain why we move tickets to review', 'Move this to the backlog']) {
    assert.equal(isTicketMove(input), false, input);
  }
});

test('move preview uses the selected board read permission and identifies the specific missing action', async () => {
  assert.equal(connectorApi().ticketMovePreviewVersion, 1);
  assert.throws(() => fixture({ access: 'write' }), /needs a read action/);
  const { live, calls, config } = fixture();
  config.actions.state = true;
  const key = ticketCatalog(live)[0].connections[0].key;
  const found = await assigned(live, undefined, undefined, { move, connectionId: key });
  assert.deepEqual(found.board, { connector: 'tracker', id: 'queue', connectionId: key, sprint: 'sprint-1' });
  assert.deepEqual(found.rows, [ticket]);
  assert.equal(found.permission, 'Change iteration');
  assert.match(found.message, /One match\./);
  assert.match(found.message, /No tickets were moved/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input, move);
  assert.equal(calls[0].team, 'Docs');
  assert.ok(calls[0].signal instanceof AbortSignal);
});

test('a preview without a verified destination cannot authorize a move even when writes are enabled', async () => {
  const { live, config } = fixture({ preview: () => ({ ...result, action: 'state' }) });
  config.actions.state = true;
  const found = await assigned(live, 'a', undefined, { move: 'Move ticket 23 to Done' });
  assert.equal(Object.hasOwn(found, 'permission'), false);
  assert.equal(found.move, undefined);
  assert.match(found.message, /No tickets were moved/i);
});

test('a shared connection remains read only even when global writes are permitted', async () => {
  const { live, projects, calls, settings, writes } = fixture({ preview: () => plan });
  projects.length = 0;
  live.engine.store.state.connectorSettings.tracker = { enabled: true, queue: { team: 'Shared' }, actions: { iteration: true } };
  const found = await assigned(live, undefined, undefined, { move });
  assert.equal(found.permission, 'Change iteration');
  assert.equal(calls[0].team, 'Shared');
  assert.equal(found.move?.permissionScope, undefined);
  if (found.move) {
    await assert.rejects(ticketMove(live, { token: found.move.token, operation: 'enable' }), InputError);
  }
  assert.deepEqual([settings, writes], [[], []]);
});

test('ambiguous, stale, unsupported or disabled connections cannot trigger a preview or pickup', async () => {
  const { live, projects, connector, config, calls } = fixture();
  const ask = extra => assigned(live, undefined, undefined, { move, ...extra });
  projects.push({ id: 'b', name: 'Shop', connectors: { tracker: { enabled: true, settings: { team: 'Shop' } } } });
  await assert.rejects(ask(), e => e.question.kind === 'connection' && e.question.candidates.length === 2);
  const key = ticketCatalog(live)[0].connections[1].key;
  await assert.rejects(ask({ scope: { projectIds: ['a'] }, connectionId: key }), /Choose a ticket connection/);
  await assert.rejects(ask({ connectionId: key, pickup: true }), /preview/);
  await assert.rejects(ask({ connectionId: key, move: 'Start work' }), /preview/);
  assert.equal(calls.length, 0);
  await ask({ connectionId: key });
  assert.equal(calls[0].team, 'Shop');
  projects.pop();
  config.actions.list = false;
  await assert.rejects(ask(), /enable board reads/);
  config.actions.list = true;
  delete connector.actions.list.hooks['ticket.previewMove'];
  await assert.rejects(ask(), /does not support ticket move previews/);
  assert.equal(calls.length, 1);
});

test('failed and malformed previews never expose an actionable ticket or permission', async () => {
  for (const item of [null, { ...result, action: 'list' }, { ...result, message: '' }, { ...result, sprint: 's?x' },
    { ...result, rows: Array(31).fill(ticket) }, { ...result, rows: [{ ...ticket, title: 42 }] },
    { ...result, rows: [{ ...ticket, input: 'https://other.example/23' }] },
    { ...result, rows: [{ ...ticket, input: 'javascript:alert(1)' }] }]) {
    const { live } = fixture({ preview: () => item });
    await assert.rejects(assigned(live, undefined, undefined, { move }), /invalid preview/);
  }
  const { live } = fixture({ preview: () => { throw new Error('Board unavailable.'); } });
  await assert.rejects(assigned(live, undefined, undefined, { move }), /Board unavailable\. No tickets were moved/);
});

test('an inline grant changes only the selected project action and requires a separate fresh confirmation', async () => {
  const { live, projects, calls, settings, writes } = fixture({ preview: () => plan });
  projects.push({ id: 'b', name: 'Other', connectors: { tracker: { enabled: true, settings: { team: 'Other' }, actions: {} } } });
  const key = ticketCatalog(live)[0].connections.find(c => c.projects.includes('a')).key;
  const before = await assigned(live, undefined, undefined, { move, connectionId: key });
  assert.equal(before.move.connector, 'Tracker');
  assert.equal(before.move.destination, 'Sprint 2');
  assert.ok(before.move.permissionScope);
  assert.ok(before.move.token);
  assert.deepEqual([settings, writes], [[], []]);
  const enabled = await ticketMove(live, { token: before.move.token, operation: 'enable' });
  assert.deepEqual(settings, [{ id: 'a', change: { tracker: { actions: { iteration: true } } } }]);
  assert.deepEqual(projects[1].connectors.tracker.actions, {});
  assert.equal(enabled.permission, undefined);
  assert.ok(enabled.move.token);
  assert.notEqual(enabled.move.token, before.move.token);
  assert.equal(writes.length, 0);
  assert.ok(calls.length >= 2);
  await assert.rejects(ticketMove(live, { token: before.move.token, operation: 'move' }), InputError);
  assert.equal(writes.length, 0);
  const moved = await ticketMove(live, { token: enabled.move.token, operation: 'move' });
  assert.equal(moved.completed, true);
  assert.equal(moved.moved, 1);
  assert.equal(moved.total, 1);
  assert.deepEqual(moved.failures, []);
  assert.deepEqual(writes, [{ args: { id: 23, revision: 3, destination: 'sprint-2' }, projectId: 'a', batch: true }]);
  assert.ok(calls.every(c => c.team === 'Docs'));
  await assert.rejects(ticketMove(live, { token: enabled.move.token, operation: 'move' }), InputError);
  assert.equal(writes.length, 1);
});

test('refresh detects an externally enabled action without moving tickets or changing settings', async () => {
  const { live, config, settings, writes } = fixture({ preview: () => plan });
  const before = await previewMove(live);
  config.actions.iteration = true;
  const refreshed = await ticketMove(live, { operation: 'refresh', token: before.move.token });
  assert.equal(refreshed.permission, undefined);
  assert.ok(refreshed.move.token);
  assert.notEqual(refreshed.move.token, before.move.token);
  await assert.rejects(ticketMove(live, { operation: 'move', token: before.move.token }), InputError);
  assert.deepEqual([settings, writes], [[], []]);
});

test('a client cannot substitute a board, action, ticket or destination in a server-owned preview', async () => {
  const { live, config, settings, writes } = fixture({ preview: () => plan });
  config.actions.iteration = true;
  for (const patch of [{ token: 'unknown' }, { operation: 'approve' }, { action: 'state' }, { connectionId: 'another' },
    { destination: 'sprint-99' }, { rows: [second] }]) {
    const { token } = (await previewMove(live)).move;
    await assert.rejects(ticketMove(live, { token, operation: 'move', ...patch }), InputError);
  }
  const { token } = (await previewMove(live)).move;
  await assert.rejects(ticketMove(fixture({ preview: () => plan }).live, { token, operation: 'move' }), InputError);
  assert.deepEqual([settings, writes], [[], []]);
});

test('invalid or duplicate candidates cannot produce a confirmation', async () => {
  for (const patch of [{ destination: '' }, { rows: [] }, { rows: [first, first] },
    { rows: [{ ...first, id: 0 }] }, { rows: [{ ...first, revision: -1 }] }, { rows: [ticket] }]) {
    const { live, config, writes, settings } = fixture({ preview: () => ({ ...plan, ...patch }) });
    config.actions.iteration = true;
    const value = await previewMove(live).catch(error => { assert.ok(error instanceof InputError); });
    assert.equal(value?.move, undefined);
    assert.deepEqual([settings, writes], [[], []]);
  }
});

// A stale plan can be rejected or replaced with a fresh preview, but may never be executed.
async function verifyStale(live, token, operation = 'move') {
  const value = await ticketMove(live, { token, operation }).catch(error => { assert.ok(error instanceof InputError); });
  if (value) {
    assert.ok(value.message);
    assert.ok(!value.completed);
    assert.notEqual(value.move?.token, token);
  }
}

test('a changed revision, selection or destination invalidates the entire batch before the first write', async () => {
  for (const patch of [{ rows: [first, { ...second, revision: 7 }] }, { rows: [first] }, { destination: 'sprint-3' }]) {
    let latest = { ...plan, rows: [first, second] };
    const { live, config, calls, writes, settings } = fixture({ preview: () => latest });
    config.actions.iteration = true;
    const { token } = (await previewMove(live)).move;
    latest = { ...latest, ...patch };
    await verifyStale(live, token);
    assert.ok(calls.length >= 2);
    assert.deepEqual([settings, writes], [[], []]);
  }
});

test('disabled writes, revoked permissions and replaced board configurations block stale confirmations and grants', async () => {
  for (const change of ['disabled', 'revoked', 'replaced', 'replaced grant']) {
    const { live, config, writes, settings } = fixture({ preview: () => plan });
    config.actions.iteration = change === 'revoked' || change === 'replaced';
    const { token } = (await previewMove(live)).move;
    if (change === 'revoked') config.actions.iteration = false;
    if (change.startsWith('replaced')) config.settings.team = 'Other';
    await verifyStale(live, token, change === 'replaced grant' ? 'enable' : 'move');
    assert.deepEqual([settings, writes], [[], []]);
  }
});

test('expired move confirmations cannot write', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { live, config, writes } = fixture({ preview: () => plan });
  config.actions.iteration = true;
  const { token } = (await previewMove(live)).move;
  t.mock.timers.tick(60 * 60 * 1000);
  await assert.rejects(ticketMove(live, { token, operation: 'move' }), InputError);
  assert.deepEqual(writes, []);
});

test('simultaneous confirmations consume one token and report only verified moves in a mixed result', async () => {
  const { live, config, writes } = fixture({ preview: () => ({ ...plan, rows: [first, second] }),
    write(args) {
      if (args.id === second.id) throw new Error('Ticket changed.');
      return confirmed(args);
    },
  });
  config.actions.iteration = true;
  const { token } = (await previewMove(live)).move;
  const attempts = await Promise.allSettled([1, 2].map(() => ticketMove(live, { token, operation: 'move' })));
  assert.equal(attempts.filter(a => a.status === 'rejected').length, 1);
  const response = attempts.find(a => a.status === 'fulfilled').value;
  assert.equal(response.completed, true);
  assert.equal(response.total, 2);
  assert.equal(response.moved, 1);
  assert.equal(response.failures.length, 1);
  assert.equal(response.failures[0].title, second.title);
  assert.ok(response.failures[0].reason);
  assert.deepEqual(writes.map(w => w.args.id).sort(), [23, 24]);
});


test('permissions are still enforced during a move and incomplete confirmations are never counted', async () => {
  for (const mode of ['revoke', 'ack missing', 'wrong id', 'same revision']) {
    let updates = 0;
    const { live, config } = fixture({ preview: () => plan, write(args, ctx) {
      if (mode === 'revoke') config.actions.iteration = false;
      ctx.batch.check();
      updates++;
      if (mode === 'ack missing') return;
      if (mode === 'wrong id') return { ...confirmed(args), id: 24 };
      if (mode === 'same revision') return { ...confirmed(args), revision: args.revision };
      return confirmed(args);
    } });
    config.actions.iteration = true;
    const { token } = (await previewMove(live)).move;
    const result = await ticketMove(live, { token, operation: 'move' });
    assert.equal(result.moved, 0);
    assert.equal(result.failures.length, 1);
    assert.equal(updates, mode === 'revoke' ? 0 : 1);
  }
});
