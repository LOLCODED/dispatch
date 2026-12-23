import assert from 'node:assert/strict';
import test from 'node:test';
import { validateConnector } from '../src/connectors/contract.mjs';
import { ConnectorRegistry } from '../src/connectors/registry.mjs';
import { ConnectorService } from '../src/connectors/service.mjs';
import { mergeHosts, RepositoryHosts } from '../src/library/hosts.mjs';
import { addressIn, addressOf, offeredView } from '../web/lib/library.mjs';

const row = (name, more) => ({ name, url: `ssh://git@code.example.test:2222/${name}.git`, private: true, updatedAt: '2026-02-01T00:00:00Z', ...more });
function setup({ answer = [row('team/player', { settings: { repository: '' } })], connectorSettings = {}, project = { id: 'p', connectors: { codehost: { enabled: true, actions: {}, settings: { address: 'https://code.example.test' } } } } } = {}) {
  const calls = [], push = { label: 'Push', access: 'write', hooks: { 'delivery.push': async () => {} } };
  const host = { id: 'codehost', name: 'Code Host', settings: { address: { label: 'Address', type: 'string', default: '' }, repository: { label: 'Repository', type: 'string', default: '' } }, actions: {
    push, list: { label: 'List', access: 'read', hooks: { 'repository.list': async ctx => { calls.push(ctx.settings.address); if (answer instanceof Error) throw answer; return answer; } } } } };
  const registry = new ConnectorRegistry([host, { id: 'other', name: 'Other', actions: { push } }]), projects = project ? [project] : [];
  const connectors = new ConnectorService({ registry, store: { state: { connectorSettings }, save() {} }, projects: () => projects });
  return { calls, host, hosts: new RepositoryHosts({ registry, connectors, projects, brain: { connectorDefaults: () => ({ other: true }) } }) };
}

test('a connected code host lists its repositories with the settings of the latest repository that uses it, and is asked once a minute', async () => {
  const { hosts, calls } = setup();
  const { items: [item], hosts: [found] } = await hosts.list(); await hosts.list();
  assert.deepEqual([calls, found, item.remote, item.settings], [['https://code.example.test'], { id: 'codehost', name: 'Code Host', icon: null, problem: null }, 'code.example.test/team/player', undefined]);
});

test('one that is off, or whose list is switched off, is never asked', async () => {
  const off = setup({ project: null }), refused = setup({ connectorSettings: { codehost: { enabled: true, actions: { list: false } } }, project: null });
  assert.deepEqual([(await off.hosts.list()).hosts, (await refused.hosts.list()).hosts, off.calls, refused.calls], [[], [], [], []]);
});

test('a host that fails says why, without a sign-in from an address, and rows without a usable address are left out', async () => {
  const { hosts: [failed] } = await setup({ answer: new Error('No access to https://me:secret@code.example.test/') }).hosts.list();
  assert.equal(failed.problem, 'No access to https://code.example.test/');
  assert.deepEqual((await setup({ answer: [{ name: 'x', url: '/etc' }, null, row('team/web')] }).hosts.list()).items.map(({ name }) => name), ['team/web']);
});

test('a repository from a host starts connected to it, with writing left as the device decides', async () => {
  const { hosts } = setup();
  assert.deepEqual(await hosts.connectorsFor('code.example.test/team/player'), { other: { enabled: false }, codehost: { enabled: true, settings: { address: 'https://code.example.test', repository: '' } } });
  assert.equal(await hosts.connectorsFor('elsewhere.example/team/player'), undefined);
});

test('listing repositories must be a read action', () => {
  const { host } = setup();
  assert.throws(() => validateConnector({ ...host, actions: { list: { ...host.actions.list, access: 'write' } } }), /repository.list needs a read action/);
});

test('two devices give one list, and a host only shows a problem when both failed', () => {
  const item = (remote, updatedAt) => ({ remote, name: remote, updatedAt }), host = problem => ({ id: 'h', problem });
  const merged = mergeHosts([{ hosts: [host('no')], items: [] }, { hosts: [host(null)], items: [item('a', 1), item('b', 2)] }, { hosts: [host('no')], items: [item('a', 1)] }]);
  assert.deepEqual([merged.hosts, merged.items.map(({ remote }) => remote)], [[host(null)], ['b', 'a']]);
});

test('the box takes an address as people copy it, and says which ones are there already', () => {
  assert.deepEqual(['https://code.example/a/b', 'git@code.example:a/b.git', 'code.example/a/b', 'player', 'my player/app'].map(addressIn), ['https://code.example/a/b', 'git@code.example:a/b.git', 'https://code.example/a/b', null, null]);
  const items = ['one', 'two', 'three'].map(name => ({ remote: `h.example/team/${name}`, place: { host: 'h.example', path: `team/${name}.git`, ssh: true } })), known = new Set([items[0].remote]);
  assert.deepEqual([offeredView({ items }, known, '').rows.map(({ remote }) => remote), offeredView({ items }, known, 'one').rows.map(({ added }) => added), addressOf(items[1])], [items.slice(1).map(({ remote }) => remote), [true], 'ssh://git@h.example/team/two.git']);
});
