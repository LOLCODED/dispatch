import test from 'node:test';
import assert from 'node:assert/strict';
import { internalProjectKeys, internalStateKeys } from '../src/settings.mjs';
import { liveFixture, settle, until } from './live-double.mjs';

// The hard rule: every setting is reachable through the registry (HTTP, CLI and dispatch_settings).
// Filling every setting through its own page's setter must leave no state or repository key the registry does not know.
test('every stored setting is declared in the settings registry', async t => {
  const { live, project } = await liveFixture(t, { project: { review: true, memory: false, browser: { enabled: true }, localFiles: [], network: { hosts: ['registry.npmjs.org'] }, services: [{ id: 'worker', command: 'npm', args: ['run', 'worker'] }], instructions: ['Use tabs'], protectedPaths: ['db/**'], databases: [{ name: 'local', access: 'write', connection: { envFile: '.env', variables: ['DATABASE_URL'] } }] } });
  live.setAccess({ mode: 'full' }); live.setBranchNaming({ mode: 'ask' }); live.engine.setConcurrency(2);
  live.setLocalEndpoints({ endpoints: [{ name: 'Ollama', kind: 'ollama', url: 'http://127.0.0.1:11434' }] }); live.setLocalAgent({ agent: 'pi' }); live.setAutoTiers({ tiers: [] });
  live.engine.store.state.hiddenModels = [];
  const registry = live.settingsRegistry, state = live.engine.store.state;
  const stateKeys = new Set(registry.global().map(entry => entry.stateKey));
  assert.deepEqual(Object.keys(state).filter(key => !stateKeys.has(key) && !internalStateKeys.includes(key)), [], 'state keys missing from src/settings.mjs');
  const fields = new Set(registry.repository(project).map(entry => entry.field));
  assert.deepEqual(Object.keys(project).filter(key => !fields.has(key) && !internalProjectKeys.includes(key)), [], 'repository fields missing from src/settings.mjs');
});

test('settings read and change through the registry, with CLI text turned into the setting’s type', async t => {
  const { live, project } = await liveFixture(t);
  const registry = live.settingsRegistry;
  assert.deepEqual(await registry.set('access.mode', 'full'), { key: 'access.mode', value: 'full' });
  assert.deepEqual(await registry.set('queue.concurrency', '3'), { key: 'queue.concurrency', value: 3 });
  await assert.rejects(registry.set('branches.naming', 'sometimes'), /one of: auto, ask/);
  await assert.rejects(registry.set('no.such.setting', 1), /No setting no.such.setting/);
  assert.throws(() => registry.get('access.mode', { repository: project.name }), /access.mode is a global setting, not one of .+ Leave out the repository/);
  assert.deepEqual(await registry.set('repository.review', 'true', { repository: project.name }), { key: 'repository.review', value: true });
  assert.deepEqual((await registry.set('repository.databases', '[{"name":"staging","access":"read","connection":{"from":"connector","connector":"ado","options":{"keyVault":"kv"}}}]', { repository: project.name })).value.map(entry => [entry.name, entry.access]), [['staging', 'read']]);
  assert.equal(live.projects[0].review, true);
  const listed = registry.describe({ repository: project.name });
  assert.ok(listed.every(entry => entry.key.startsWith('repository.') && entry.description)); assert.ok(registry.describe().some(entry => entry.key === 'providers.claude.enabled'));
});

test('a repository’s policy starts off and changes through the registry, CLI text and dispatch_settings', async t => {
  const { live, project } = await liveFixture(t);
  const registry = live.settingsRegistry, repository = { repository: project.name };
  assert.equal(registry.get('repository.repositoryPolicy', repository), false);
  assert.ok(registry.describe(repository).some(entry => entry.key === 'repository.repositoryPolicy' && entry.type === 'boolean' && /AGENTS\.md/.test(entry.description)));
  assert.deepEqual(await registry.set('repository.repositoryPolicy', 'on', repository), { key: 'repository.repositoryPolicy', value: true });
  assert.equal(live.projects[0].repositoryPolicy, true);
  live.interactions = { request: async () => ({ answers: { setting: { answers: ['Change it'] } } }) };
  const changed = await live.settingsTool.call({ id: 'r1', project, events: [] }, { action: 'set', key: 'repository.repositoryPolicy', value: false, repository: project.name });
  assert.deepEqual(JSON.parse(changed.content[0].text), { key: 'repository.repositoryPolicy', value: false });
  assert.equal(live.projects[0].repositoryPolicy, false);
});

test('a connector setting marked secret is never read back', async t => {
  const { live, project } = await liveFixture(t);
  Object.defineProperty(live, 'connectorList', { value: [{ id: 'vault', name: 'Vault', enabled: false, actions: [], settings: [{ key: 'token', secret: true }, { key: 'region', secret: false }] }] });
  const masked = live.settingsRegistry.masked('connectors', { vault: { enabled: true, settings: { token: 'abc123', region: 'eu' } } }, project);
  assert.deepEqual(masked.vault.settings, { token: '<secret>', region: 'eu' });
});

test('the web code keeps nothing in browser storage that should be a setting', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs'), { join } = await import('node:path');
  const { browserEvents, browserStateKeys, preferenceSpecs } = await import('../src/preferences.mjs');
  const files = dir => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.(m?js|jsx)$/.test(name) ? [path] : []; });
  const literals = files('web').flatMap(path => [...readFileSync(path, 'utf8').matchAll(/['`](dispatch-[a-z0-9-]+)/g)].map(match => match[1]));
  const known = literal => browserEvents.includes(literal) || browserStateKeys.some(key => literal === key || (key.endsWith('-') && literal.startsWith(key)));
  assert.deepEqual([...new Set(literals.filter(literal => !known(literal)))], [], 'register these in src/preferences.mjs as a setting, or as browser state');
  assert.ok(Object.values(preferenceSpecs).every(spec => !literals.includes(spec.cache)), 'web code reads a preference from storage directly instead of through server-preferences');
});

test('preferences are validated settings, stored on the server and read back with their defaults', async t => {
  const { live } = await liveFixture(t);
  const { fromCache, cacheText } = await import('../src/preferences.mjs');
  const registry = live.settingsRegistry;
  assert.equal(registry.get('appearance.theme'), 'system');
  assert.deepEqual(registry.preferences().unset.includes('appearance.theme'), true);
  await registry.set('appearance.theme', 'dark'); await registry.set('attention.volume', '35'); await registry.set('keybinds', '{"fullScreen":"Alt+G"}');
  assert.deepEqual([registry.get('appearance.theme'), registry.get('attention.volume'), registry.get('keybinds')], ['dark', 35, { fullScreen: 'Alt+G' }]);
  assert.equal(registry.preferences().unset.includes('appearance.theme'), false);
  await assert.rejects(registry.set('appearance.theme', 'purple'), /one of: system, dark, light/);
  await assert.rejects(registry.set('attention.volume', 400), /does not take that value/);
  assert.equal(fromCache('attention.volume', '35'), 35); assert.equal(fromCache('appearance.theme', 'purple'), undefined); assert.equal(cacheText('keybinds', { a: 'B' }), '{"a":"B"}');
});

test('dispatch_settings reads freely and changes a setting only when the operator approves', async t => {
  const { live, project } = await liveFixture(t);
  const asked = [], answer = { value: 'Change it' }, run = { id: 'r1', project, events: [] };
  live.interactions = { request: async (target, request) => { asked.push(request.questions[0].question); return { answers: { setting: { answers: [answer.value] } } }; } };
  const call = args => live.settingsTool.call(run, args).then(result => JSON.parse(result.content[0].text.startsWith('The operator') ? JSON.stringify(result.content[0].text) : result.content[0].text));
  assert.deepEqual((await call({ action: 'list', search: 'theme' })).map(entry => entry.key), ['appearance.theme']);
  assert.deepEqual(await call({ action: 'get', key: 'appearance.theme' }), { key: 'appearance.theme', value: 'system' });
  assert.deepEqual(await call({ action: 'set', key: 'appearance.theme', value: 'dark' }), { key: 'appearance.theme', value: 'dark' });
  assert.deepEqual(asked, ['Change appearance.theme from system to dark?']);
  answer.value = 'Leave it';
  assert.match(await call({ action: 'set', key: 'repository.review', value: true, repository: project.name }), /kept repository.review/);
  assert.equal(live.projects[0].review, false); assert.equal(live.settingsRegistry.get('appearance.theme'), 'dark');
  await assert.rejects(live.settingsTool.call(run, { action: 'set', key: 'appearance.theme' }), /set needs a value/);
});

test('dispatch_settings finds the task’s repository network and an approved host reaches the task’s next turn', async t => {
  const { live, project } = await liveFixture(t);
  live.interactions = { request: async () => ({ answers: { setting: { answers: ['Change it'] } } }) };
  const run = { id: 'r1', projectId: project.id, project: structuredClone(project), access: 'home', linked: [], events: [] };
  const started = structuredClone(run.project.network);
  const call = args => live.settingsTool.call(run, args).then(result => JSON.parse(result.content[0].text));
  const found = await call({ action: 'list', search: 'network' });
  assert.deepEqual(found.map(entry => [entry.key, entry.repository]), [['repository.network', project.name]]);
  const changed = await call({ action: 'set', key: 'repository.network', value: { hosts: ['api.example.test'] }, repository: project.name });
  assert.deepEqual(changed.value, { hosts: ['api.example.test'], localPorts: false });
  assert.match(changed.appliesFrom, /next turn of this task.+stop retrying/);
  assert.deepEqual(live.turnAccess(run).network.hosts, ['api.example.test']);
  assert.deepEqual(run.project.network, started, 'the task’s own copy is left as it started');
  live.interactions = { request: async () => ({ answers: { setting: { answers: ['Keep registry.npmjs.org and add api.example.test'] } } }) };
  assert.match(await live.settingsTool.call(run, { action: 'set', key: 'repository.network', value: { hosts: [] }, repository: project.name }).then(result => result.content[0].text), /did not approve repository.network as asked\. Their reply: Keep registry/);
  live.interactions = { request: async () => ({ answers: { setting: { answers: ['Change it'] } } }) };
  await assert.rejects(live.settingsTool.call(run, { action: 'set', key: 'repository.network', value: { localPorts: 'yes' }, repository: project.name }), /Local ports must be true or false\. repository\.network expects: Sandbox network: \{ hosts, localPorts \}\. It is now \{"hosts":\["api\.example\.test"\]/);
});

test('an approved sandbox host continues the blocked task on its own once, and the next turn has the host', async t => {
  const turns = [];
  const blocked = summary => ({ outcome: 'blocked', sessionId: 'session-1', summary: `DISPATCH_BLOCKED: ${summary}` });
  const { live, engine, project } = await liveFixture(t, { behavior: async (options, turn) => {
    turns.push({ hosts: options.network?.hosts ?? [], prompt: options.prompt });
    if (turn > 1) return blocked('The request still fails once the host is allowed.');
    const result = await options.tools.call('dispatch_settings', { action: 'set', key: 'repository.network', value: { hosts: ['api.example.test'] }, repository: project.name });
    assert.match(result.content[0].text, /dispatch starts on its own once this turn ends/);
    return blocked('I will retry the request with the new host.');
  } });
  const run = await live.create({ projectId: project.id, input: 'Call the example API' });
  await until(() => live.interactions.pending.has(run.id));
  live.interactions.answer(run.id, { requestId: run.interactions.at(-1).id, answers: { setting: 'Change it' } });
  await settle(engine, run); await until(() => run.supersededBy);
  const next = engine.get(run.supersededBy); await settle(engine, next);
  assert.match(next.input, /^The sandbox hosts the operator approved apply from this turn/);
  assert.deepEqual(turns.map(turn => turn.hosts), [[], ['api.example.test']]);
  assert.ok(run.events.some(event => event.message === 'Continuing with the sandbox hosts you approved.'));
  await live.finished(next);
  assert.equal(next.supersededBy, undefined); assert.equal(next.status, 'blocked');
});

test('dispatch_settings refuses database addresses as sandbox hosts without asking, since the sandbox never carries their connections', async t => {
  const { live, project } = await liveFixture(t);
  let asked = 0;
  live.interactions = { request: async () => { asked++; return { answers: { setting: { answers: ['Change it'] } } }; } };
  const run = { id: 'r1', projectId: project.id, project: structuredClone(project), access: 'home', linked: [], events: [] };
  for (const hosts of [['*.postgres.database.azure.com'], ['app-db.example.postgres.database.azure.com'], ['127.0.0.1'], ['db.rds.amazonaws.com']]) {
    const result = await live.settingsTool.call(run, { action: 'set', key: 'repository.network', value: JSON.stringify({ hosts }), repository: project.name });
    assert.equal(result.isError, true); assert.match(result.content[0].text, /database address: the sandbox only carries web requests[\s\S]*dispatch_sql[\s\S]*DISPATCH_REMAINING/);
  }
  assert.equal(asked, 0); assert.deepEqual(live.projects[0].network.hosts, project.network.hosts);
  await live.settingsTool.call(run, { action: 'set', key: 'repository.network', value: { hosts: ['api.example.test'] }, repository: project.name });
  assert.equal(asked, 1);
});

test('a host the sandbox refused is asked about after the turn, and allowing it continues with the host', async t => {
  const turns = [];
  const { live, engine, project } = await liveFixture(t, { behavior: async (options, turn) => {
    turns.push(options.network?.hosts ?? []);
    if (turn === 1) {
      options.onTool({ id: 'b1', name: 'Bash', phase: 'started', input: { command: 'npx some-mcp' } });
      options.onTool({ id: 'b1', name: 'Bash', phase: 'completed', output: 'failed\n<sandbox_violations>\ndeny network-outbound registry.npmjs.org:443 (user denied)\ndeny network-outbound db.example.test:5432\n</sandbox_violations>' });
    }
    return { outcome: 'completed', sessionId: 'session-1', summary: 'Done what I could.\nDISPATCH_COMMIT: chore: nothing' };
  } });
  const run = await live.create({ projectId: project.id, input: 'Start the connector' });
  await settle(engine, run); await until(() => run.networkAsk);
  assert.deepEqual(run.networkAsk, { hosts: ['registry.npmjs.org'], projectId: project.id, repository: project.name });
  assert.equal(run.supersededBy, undefined, 'nothing continues until the operator answers');
  const next = await live.settleNetwork(run.id, { action: 'allow-network' });
  assert.deepEqual(live.projects.find(item => item.id === project.id).network.hosts, ['registry.npmjs.org']);
  assert.equal(run.networkAsk.resolution, 'allowed'); await settle(engine, next);
  assert.deepEqual(turns.at(-1), ['registry.npmjs.org']);
  await assert.rejects(live.settleNetwork(run.id, { action: 'allow-network' }), /no blocked hosts/);
});

test('keeping a refused host blocked closes the question without a new turn', async t => {
  const { live, engine, project } = await liveFixture(t, { behavior: async options => {
    options.onTool({ id: 'b1', name: 'Bash', phase: 'completed', output: 'deny network-outbound example.com:443' });
    return { outcome: 'completed', sessionId: 'session-1', summary: 'Done.\nDISPATCH_COMMIT: chore: nothing' };
  } });
  const run = await live.create({ projectId: project.id, input: 'Fetch it' });
  await settle(engine, run); await until(() => run.networkAsk);
  await live.settleNetwork(run.id, { action: 'keep-network' });
  assert.equal(run.networkAsk.resolution, 'kept'); assert.equal(run.supersededBy, undefined);
  assert.deepEqual(live.projects.find(item => item.id === project.id).network?.hosts ?? [], []);
});

test('behavior verification defaults on for new and older repositories and preserves an explicit opt-out', async t => {
  const { live, project } = await liveFixture(t);
  const repository = { repository: project.id }, registry = live.settingsRegistry;
  assert.equal(registry.get('repository.verify', repository), true);
  delete project.verify;
  assert.equal(registry.get('repository.verify', repository), true);
  const before = live.newRun(project, { title: 'Example' }, 'Example');
  assert.equal(before.project.verify, true);
  assert.deepEqual(await registry.set('repository.verify', 'off', repository), { key: 'repository.verify', value: false });
  const saved = live.projects.find(item => item.id === project.id);
  await live.saveProject({ ...saved, verify: undefined, confirmed: true }, saved.id);
  const after = live.newRun(live.projects.find(item => item.id === project.id), { title: 'Example' }, 'Example');
  assert.equal(after.project.verify, false);
  assert.equal(before.project.verify, true);
  assert.match(live.workerPrompt(before), /Verification is part of this task\./);
  assert.doesNotMatch(live.workerPrompt(after), /Verification is part of this task\./);
  assert.doesNotMatch(live.workerPrompt({ ...before, kind: 'answer' }), /Verification is part of this task\./);
});
