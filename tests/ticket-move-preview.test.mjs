import assert from 'node:assert/strict';
import test from 'node:test';
import { connectorApi } from '../src/connectors/api.mjs';
import { ConnectorRegistry } from '../src/connectors/registry.mjs';
import { ConnectorService } from '../src/connectors/service.mjs';
import { isTicketMove } from '../src/ticket-move.mjs';
import { assigned } from '../src/director-control.mjs';
import { ticketCatalog } from '../src/ticket-sources.mjs';

const move = 'Can you look at the board under me and see last weeks sprint for all the stuff in “New” and move it to the current sprint?';
const ticket = { input: 'https://board.example/items/23', title: '#23 Update docs', state: 'New' };
const result = { action: 'iteration', message: 'One match.', sprint: 'sprint-1', rows: [ticket] };

function fixture({ preview = () => result, access = 'read' } = {}) {
  const calls = [];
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
          return preview();
        },
      } },
      read: { access: 'read', label: 'Read tickets', hooks: {
        'ticket.detect': input => input === ticket.input && { id: '23' }, 'ticket.read': unexpected,
      } },
      iteration: { label: 'Change iteration', access: 'write', ui: { move: unexpected } },
      state: { label: 'Change state', access: 'write', ui: { move: unexpected } },
    },
  };
  const registry = new ConnectorRegistry([connector]);
  const store = { state: { connectorSettings: {} }, save: unexpected };
  const projects = [{ id: 'a', name: 'Docs', connectors: { tracker: { enabled: true, settings: { team: 'Docs' }, actions: {} } } }];
  const connectors = new ConnectorService({ registry, store, projects: () => projects });
  const live = { registry, connectors, projects, router: { saved: projects }, engine: { store }, create: unexpected };
  return { live, calls, connector, projects, config: projects[0].connectors.tracker };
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
  assert.match(found.message, /One match\. No tickets were moved\. Change iteration is switched off/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input, move);
  assert.equal(calls[0].team, 'Docs');
  assert.ok(calls[0].signal instanceof AbortSignal);
});

test('the board still requires an individual move when a write action is enabled', async () => {
  const { live, config } = fixture({ preview: () => ({ ...result, action: 'state' }) });
  config.actions.state = true;
  const found = await assigned(live, 'a', undefined, { move: 'Move ticket 23 to Done' });
  assert.equal(Object.hasOwn(found, 'permission'), false);
  assert.match(found.message, /No tickets were moved\. Review moves individually/);
});

test('a shared connection remains read only even when global writes are permitted', async () => {
  const { live, projects, calls } = fixture();
  projects.length = 0;
  live.engine.store.state.connectorSettings.tracker = { enabled: true, queue: { team: 'Shared' }, actions: { iteration: true } };
  const found = await assigned(live, undefined, undefined, { move });
  assert.equal(found.permission, 'Change iteration');
  assert.equal(calls[0].team, 'Shared');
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
