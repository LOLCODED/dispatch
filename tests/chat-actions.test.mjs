import assert from 'node:assert/strict';
import test from 'node:test';
import { connectorApi } from '../src/connectors/api.mjs';
import { ConnectorRegistry } from '../src/connectors/registry.mjs';
import { ConnectorService } from '../src/connectors/service.mjs';
import { InputError } from '../src/engine.mjs';
import { chatAction, hasChatActions, matchAction, previewAction } from '../src/chat-actions.mjs';

const input = 'Archive my drafts';
const first = { title: 'Introduction', state: 'Draft', key: 'abc', version: '3', payload: { path: 'private/a', version: 3 } };
const second = { title: 'Glossary', state: 'Draft', key: 'def', version: '6', payload: { path: 'private/b', version: 6 } };
const plan = { message: 'One draft found.', rows: [first], action: 'archive', confirmLabel: 'Archive drafts', itemsLabel: 'drafts' };
const project = (id, name) => ({ id, name, connectors: { library: { enabled: true, settings: { collection: name }, actions: {} } } });

function fixture({ preview = () => plan, readAccess = 'read', writeAccess = 'write', write = () => ({ confirmed: true }) } = {}) {
  const matches = [], reads = [], writes = [], settings = [];
  const unexpected = () => assert.fail('Unexpected task, write or save');
  const connector = {
    id: 'library', name: 'Library',
    settings: { collection: { type: 'string', label: 'Collection' } },
    actions: {
      list: { access: readAccess, label: 'List drafts', hooks: {
        'chat.match': text => {
          matches.push(text);
          return text === input ? { label: 'Preview archive' } : null;
        },
        'chat.preview': async (args, ctx) => {
          reads.push({ input: args.input, collection: ctx.settings.collection, signal: ctx.signal });
          return structuredClone(await preview());
        },
      } },
      archive: { label: 'Archive', access: writeAccess, async chatApply(payload, ctx) {
        writes.push({ payload, collection: ctx.settings.collection, batch: typeof ctx.batch?.check === 'function' });
        return write(payload, ctx);
      } },
      publish: { label: 'Publish', access: 'write', chatApply: unexpected },
    },
  };
  const registry = new ConnectorRegistry([connector]);
  const store = { state: { connectorSettings: {} }, save: unexpected };
  const projects = [project('a', 'Docs')];
  const connectors = new ConnectorService({ registry, store, projects: () => projects });
  const live = { registry, connectors, projects, router: { saved: projects }, engine: { desktop: true, store }, create: unexpected,
    setConnector(id, change) {
      settings.push({ id, change });
      const selected = projects.find(item => item.id === id);
      Object.assign(selected.connectors.library.actions, change.library.actions);
      return selected;
    },
  };
  return { live, matches, reads, writes, settings, connector, projects, config: projects[0].connectors.library };
}

test('chat previews belong on a paired read action and confirmations require a write action', () => {
  assert.equal(connectorApi().chatActionsVersion, 1);
  assert.throws(() => fixture({ readAccess: 'write' }), /read action/);
  assert.throws(() => fixture({ writeAccess: 'read' }), /write action/);
  const { connector } = fixture();
  delete connector.actions.list.hooks['chat.preview'];
  assert.throws(() => new ConnectorRegistry([connector]), /same read action/);
});

test('a failed or asynchronous matcher cannot offer an action or disrupt chat', async () => {
  const { live, connector, reads } = fixture();
  for (const match of [() => { throw new Error(); }, async () => { throw new Error(); }, async () => ({ label: 'Unexpected' })]) {
    connector.actions.list.hooks['chat.match'] = match;
    assert.deepEqual(matchAction(live, input), {});
    assert.deepEqual(await previewAction(live, input), { matched: false });
  }
  assert.deepEqual(reads, []);
});

test('matching is local and preview exposes display fields without exposing the write payload', async () => {
  const { live, reads, writes, settings, config } = fixture();
  config.actions.publish = true;
  assert.equal(hasChatActions(live), true);
  assert.deepEqual(matchAction(live, 'Edit the introduction'), {});
  assert.deepEqual(await previewAction(live, 'Edit the introduction'), { matched: false });
  assert.deepEqual(matchAction(live, input), { label: 'Preview archive' });
  assert.equal(reads.length, 0);
  const found = await previewAction(live, input);
  assert.deepEqual(found.rows, [{ title: first.title, state: first.state }]);
  assert.match(found.message, /One draft found/);
  assert.equal(found.preview.permission, 'Archive');
  assert.equal(found.preview.itemsLabel, 'drafts');
  assert.doesNotMatch(JSON.stringify(found), /private\/a/);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].input, input);
  assert.equal(reads[0].collection, 'Docs');
  assert.ok(reads[0].signal instanceof AbortSignal);
  assert.deepEqual([settings, writes], [[], []]);
});

test('disabled plugins, disabled reads and absent plugins cannot make calls from chat', async () => {
  for (const state of ['disabled', 'revoked', 'absent']) {
    const { live, config, reads, matches, writes, settings } = fixture();
    if (state === 'disabled') config.enabled = false;
    if (state === 'revoked') config.actions.list = false;
    if (state === 'absent') live.registry.remove('library');
    assert.equal(hasChatActions(live), false);
    assert.deepEqual(matchAction(live, input), {});
    assert.deepEqual(await previewAction(live, input), { matched: false });
    assert.deepEqual([matches, reads, settings, writes], [[], [], [], []]);
  }
});

test('an informational result has no confirmation even when a write action is enabled', async () => {
  const rows = [{ title: first.title, state: first.state }];
  const { live, config, settings, writes } = fixture({ preview: () => ({ message: 'Draft found.', rows }) });
  config.actions.archive = true;
  const found = await previewAction(live, input);
  assert.deepEqual(found.rows, rows);
  assert.equal(found.preview?.token, undefined);
  assert.equal(found.preview?.confirmLabel, undefined);
  assert.deepEqual([settings, writes], [[], []]);
});

test('shared settings alone cannot authorize writes or inline grants without a saved project', async () => {
  const { live, projects, settings, writes, connector } = fixture();
  projects.length = 0;
  connector.settings.collection.queue = true;
  live.engine.store.state.connectorSettings.library = { enabled: true, queue: { collection: 'Shared' }, actions: { archive: true } };
  const found = await previewAction(live, input);
  assert.equal(found.preview?.token, undefined);
  assert.equal(found.preview?.permissionScope, undefined);
  assert.deepEqual([settings, writes], [[], []]);
});

test('ambiguous connections require a choice, and a connection cannot escape the selected workspace', async () => {
  const { live, projects, reads } = fixture();
  projects.push(project('b', 'Other'));
  let selected;
  await assert.rejects(previewAction(live, input), error => {
    assert.equal(error.question.kind, 'connection');
    assert.equal(error.question.candidates.length, 2);
    selected = error.question.candidates.find(item => item.name.includes('Other')).id;
    return true;
  });
  assert.equal(reads.length, 0);
  await previewAction(live, input, { connectionId: selected, scope: { id: 'docs', projectIds: ['a'] } })
    .catch(error => assert.ok(error instanceof InputError));
  assert.equal(reads.length, 0);
  await previewAction(live, input, { connectionId: selected });
  await previewAction(live, input, { projectId: 'a' });
  assert.deepEqual(reads.map(read => read.collection), ['Other', 'Docs']);
});

test('an inline grant changes only the selected project action and requires a separate fresh confirmation', async () => {
  const { live, projects, reads, settings, writes } = fixture();
  projects.push(project('b', 'Other'));
  const before = await previewAction(live, input, { projectId: 'a' });
  assert.equal(before.preview.connector, 'Library');
  assert.equal(before.preview.confirmLabel, 'Archive drafts');
  assert.equal(before.preview.permissionScope, 'Docs');
  assert.ok(before.preview.token);
  assert.deepEqual([settings, writes], [[], []]);
  const enabled = await chatAction(live, { token: before.preview.token, operation: 'enable' });
  assert.deepEqual(settings, [{ id: 'a', change: { library: { actions: { archive: true } } } }]);
  assert.deepEqual(projects[1].connectors.library.actions, {});
  assert.equal(enabled.preview.permission, undefined);
  assert.ok(enabled.preview.token);
  assert.notEqual(enabled.preview.token, before.preview.token);
  assert.equal(writes.length, 0);
  assert.ok(reads.length >= 2);
  await assert.rejects(chatAction(live, { token: before.preview.token, operation: 'confirm' }), InputError);
  assert.equal(writes.length, 0);
  const count = reads.length;
  const outcome = await chatAction(live, { token: enabled.preview.token, operation: 'confirm' });
  assert.ok(reads.length > count);
  assert.equal(outcome.completed, true);
  assert.equal(outcome.confirmed, 1);
  assert.equal(outcome.total, 1);
  assert.deepEqual(outcome.failures, []);
  assert.deepEqual(writes, [{ payload: first.payload, collection: 'Docs', batch: true }]);
  assert.ok(reads.every(read => read.collection === 'Docs'));
  await assert.rejects(chatAction(live, { token: enabled.preview.token, operation: 'confirm' }), InputError);
  assert.equal(writes.length, 1);
});

test('refresh detects an externally enabled action without applying it or changing settings', async () => {
  const { live, config, settings, writes } = fixture();
  const before = await previewAction(live, input);
  config.actions.archive = true;
  const refreshed = await chatAction(live, { operation: 'refresh', token: before.preview.token });
  assert.equal(refreshed.preview.permission, undefined);
  assert.ok(refreshed.preview.token);
  assert.notEqual(refreshed.preview.token, before.preview.token);
  await assert.rejects(chatAction(live, { operation: 'confirm', token: before.preview.token }), InputError);
  assert.deepEqual([settings, writes], [[], []]);
});

test('a client cannot override a server-owned preview or confirm it in another service', async () => {
  const { live, config, settings, writes } = fixture();
  config.actions.archive = true;
  for (const patch of [{ token: 'unknown' }, { operation: 'approve' }, { action: 'publish' }, { connectionId: 'another' },
    { payload: second.payload }, { rows: [second] }]) {
    const { token } = (await previewAction(live, input)).preview;
    await assert.rejects(chatAction(live, { token, operation: 'confirm', ...patch }), InputError);
  }
  const { token } = (await previewAction(live, input)).preview;
  await assert.rejects(chatAction(fixture().live, { token, operation: 'confirm' }), InputError);
  assert.deepEqual([settings, writes], [[], []]);
});

test('invalid or duplicate candidates cannot produce a confirmation', async () => {
  for (const patch of [{ message: '' }, { action: 'list' }, { action: 'unknown' }, { confirmLabel: '' },
    { rows: [] }, { rows: [first, first] }, { rows: [{ ...first, key: '' }] }, { rows: [{ ...first, version: '' }] },
    { rows: [{ ...first, title: 42 }] }, { rows: [{ ...first, payload: undefined }] }]) {
    const { live, config, writes, settings } = fixture({ preview: () => ({ ...plan, ...patch }) });
    config.actions.archive = true;
    const found = await previewAction(live, input).catch(error => { assert.ok(error instanceof InputError); });
    assert.equal(found?.preview?.token, undefined);
    assert.deepEqual([settings, writes], [[], []]);
  }
});

// A stale plan can be rejected or replaced with a fresh preview, but may never be executed.
async function verifyStale(live, token, operation = 'confirm') {
  const value = await chatAction(live, { token, operation }).catch(error => { assert.ok(error instanceof InputError); });
  if (value) {
    assert.ok(value.message);
    assert.ok(!value.completed);
    assert.notEqual(value.preview?.token, token);
  }
}

test('a changed version, selection, action or payload invalidates the entire batch before the first write', async () => {
  for (const patch of [{ rows: [first, { ...second, version: '7' }] }, { rows: [first] }, { action: 'publish' },
    { rows: [first, { ...second, payload: { path: 'private/c' } }] }]) {
    let latest = { ...plan, rows: [first, second] };
    const { live, config, reads, writes, settings } = fixture({ preview: () => latest });
    config.actions.archive = config.actions.publish = true;
    const { token } = (await previewAction(live, input)).preview;
    latest = { ...latest, ...patch };
    await verifyStale(live, token);
    assert.ok(reads.length >= 2);
    assert.deepEqual([settings, writes], [[], []]);
  }
});

test('disabled writes, revoked permissions and changed configuration block stale confirmations and grants', async () => {
  for (const change of ['disabled', 'revoked', 'replaced', 'replaced grant']) {
    const { live, config, writes, settings } = fixture();
    config.actions.archive = change === 'revoked' || change === 'replaced';
    const { token } = (await previewAction(live, input)).preview;
    if (change === 'revoked') config.actions.archive = false;
    if (change.startsWith('replaced')) config.settings.collection = 'Other';
    await verifyStale(live, token, change === 'replaced grant' ? 'enable' : 'confirm');
    assert.deepEqual([settings, writes], [[], []]);
  }
});

test('expired confirmations cannot write', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { live, config, writes } = fixture();
  config.actions.archive = true;
  const { token } = (await previewAction(live, input)).preview;
  t.mock.timers.tick(60 * 60 * 1000);
  await assert.rejects(chatAction(live, { token, operation: 'confirm' }), InputError);
  assert.deepEqual(writes, []);
});

test('simultaneous confirmations consume one token and report only verified results', async () => {
  const { live, config, writes } = fixture({ preview: () => ({ ...plan, rows: [first, second] }),
    write(payload) {
      if (payload.path === second.payload.path) throw new Error('Private log details');
      return { confirmed: true };
    },
  });
  config.actions.archive = true;
  const { token } = (await previewAction(live, input)).preview;
  const attempts = await Promise.allSettled([1, 2].map(() => chatAction(live, { token, operation: 'confirm' })));
  assert.equal(attempts.filter(a => a.status === 'rejected').length, 1);
  const response = attempts.find(a => a.status === 'fulfilled').value;
  assert.equal(response.completed, true);
  assert.equal(response.total, 2);
  assert.equal(response.confirmed, 1);
  assert.equal(response.failures.length, 1);
  assert.equal(response.failures[0].title, second.title);
  assert.ok(response.failures[0].reason);
  assert.doesNotMatch(JSON.stringify(response), /Private log details|private\//);
  assert.deepEqual(writes.map(w => w.payload.path).sort(), [first.payload.path, second.payload.path]);
});

test('permissions are enforced during application and incomplete confirmations are never counted', async () => {
  for (const mode of ['revoke', 'ack missing', 'ack false', 'ack invalid']) {
    let updates = 0;
    const { live, config } = fixture({ write(args, ctx) {
      if (mode === 'revoke') config.actions.archive = false;
      ctx.batch.check();
      updates++;
      if (mode === 'ack missing') return;
      return { confirmed: mode === 'ack invalid' ? 'yes' : mode !== 'ack false' };
    } });
    config.actions.archive = true;
    const { token } = (await previewAction(live, input)).preview;
    const result = await chatAction(live, { token, operation: 'confirm' });
    assert.equal(result.confirmed, 0);
    assert.equal(result.failures.length, 1);
    assert.equal(updates, mode === 'revoke' ? 0 : 1);
  }
});

test('preview errors expose only the connector’s public explanation', async () => {
  for (const publicMessage of ['Please sign in again.', undefined]) {
    const { live, settings, writes } = fixture({ preview() {
      throw Object.assign(new Error('Private log details'), { publicMessage });
    } });
    await assert.rejects(previewAction(live, input), error => {
      assert.ok(error instanceof InputError);
      assert.doesNotMatch(error.message, /Private log details/);
      if (publicMessage) assert.ok(error.message.includes(publicMessage));
      return true;
    });
    assert.deepEqual([settings, writes], [[], []]);
  }
});
