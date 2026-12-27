import assert from 'node:assert/strict';
import test from 'node:test';
import { ChatReader, chatsTool, pickMessages, ranked } from '../src/chat-reader.mjs';
import { bridgeQuestions, toolSet } from '../src/dispatch-tools.mjs';

const here = '11111111-1111-4111-8111-111111111111', there = '22222222-2222-4222-8222-222222222222', away = '33333333-3333-4333-8333-333333333333';
const talk = [{ you: true, text: 'Move the photos' }, { you: false, text: 'Moved. The key is ghp_0123456789abcdefghijklmnopqrstuvwxyzAB.' }];

const copying = [{ name: 'Copy to the NAS', state: 'running', progress: { percent: 40 }, minutesLeft: 12 }];

function setup({ online = true, access = ['manage'], old = false } = {}) {
  const run = { id: 'now', mode: 'live', input: 'What did I do?', createdAt: '2026-01-03' }, asked = [];
  const runs = [run, { id: 'b', previousRunId: 'a', mode: 'live', input: 'And the music?', summary: 'Also moved.', createdAt: '2026-01-02', execution: { provider: 'codex' } }, { id: 'a', mode: 'live', title: 'Photo storage', input: 'Plan it', summary: 'Planned.', createdAt: '2026-01-01' }];
  const live = { engine: { runs, store: { state: {}, save() {} } }, runAccess: () => 'full' };
  const terminals = { list: () => [{ id: 'tab-1', name: 'Home', profile: 'shell', status: 'running', createdAt: '2026-01-01' }], get: () => ({ frame: JSON.stringify({ tail: 'disk is 80% full' }) }), earlier: { list: async () => [{ id: here, cli: 'claude', name: 'Edit photo app', at: '2026-01-02', where: 'app' }], read: async () => ({ messages: talk }) } };
  const conversations = { found: [{ ref: `cli:${away}`, kind: 'cli', cli: 'codex', title: 'Photo backup', at: '2026-01-01', where: 'nas' }, { kind: 'chat', ref: `chat:${there}`, title: 'Series to the NAS', at: '2026-01-04', state: 'Implementing', said: 'photo' }] };
  const remote = { visit: async path => { asked.push(path); return path; }, read: async path => path.startsWith('/api/conversations/cli/') ? { title: 'Photo backup', cli: 'codex', messages: talk } : old ? Promise.reject(Object.assign(new Error('Not found'), { unsupported: true })) : path.includes('?') ? conversations : { title: 'Series to the NAS', cli: 'claude', state: 'Implementing', jobs: copying, messages: talk } };
  const servers = { overview: () => [{ origin: 'https://shed.test', name: 'Shed', online, access }], find: origin => ({ origin }), remote: () => remote };
  const sync = { threads: () => ({ threads: [{ id: there, turnIds: [there], title: 'Photo prints', repositories: ['prints'], latest: { finishedAt: '2026-01-01', deviceName: 'Laptop' } }] }), thread: () => ({ thread: { id: there, title: 'Photo prints', latest: { deviceName: 'Laptop' } }, turns: [{ request: 'Print', answer: 'Printed', provider: 'claude' }] }) };
  return { run, asked, reader: new ChatReader({ live, terminals, sync, servers, device: { name: 'PC' } }) };
}

test('one search looks at the CLI, chats, tabs and other devices, but not at the chat that asks', async () => {
  const { run, reader } = setup(), { found } = await reader.call(run, { action: 'find', query: 'photo' });
  assert.deepEqual(found.map(item => item.ref).sort(), [`chat:${there}`, 'chat:b', `cli:${here}`, `cli:shed.test:${away}`, `chat:shed.test:${there}`].sort());
  assert.ok((await reader.find(run)).found.some(item => item.ref === 'tab:tab-1')); assert.ok(!(await reader.find(run)).found.some(item => item.ref === 'chat:now'));
});

test('a chat on another device is read with its state now and its background jobs', async () => {
  const { run, reader } = setup(), read = await reader.read(run, { ref: `chat:shed.test:${there}` });
  assert.deepEqual([read.title, read.device, read.state, read.jobs], ['Series to the NAS', 'Shed', 'Implementing', copying]); assert.doesNotMatch(JSON.stringify(read), /ghp_0123/);
  assert.deepEqual([run.reads[0].kind, run.reads[0].origin, run.reads[0].href], ['chat', 'https://shed.test', undefined]);
  await assert.rejects(reader.read(run, { ref: 'chat:shed.test:../../x' }), /ref from find/);
  await assert.rejects(setup({ online: false }).reader.read(run, { ref: `chat:shed.test:${there}` }), /off/); await assert.rejects(setup({ access: ['run'] }).reader.read(run, { ref: `chat:shed.test:${there}` }), /may not look/);
  const old = setup({ old: true }), { found, notLookedAt } = await old.reader.find(old.run, 'photo');
  assert.ok(!found.some(item => item.device === 'Shed')); assert.match(notLookedAt[0], /updated there/);
  assert.equal((await setup({ access: ['read'] }).reader.read(run, { ref: `chat:shed.test:${there}` })).title, 'Series to the NAS');
});

test('a device that is off or closed is named instead of left out in silence', async () => {
  const off = setup({ online: false }); assert.deepEqual((await off.reader.find(off.run, 'photo')).notLookedAt, ['Shed: it is off or cannot be reached']);
  await assert.rejects(off.reader.read(off.run, { ref: `cli:shed.test:${away}` }), /off/);
  const closed = setup({ access: ['run'] }); assert.match((await closed.reader.find(closed.run, 'photo')).notLookedAt[0], /may not look/); assert.deepEqual(closed.asked, []);
});

test('reading leaves one line in the chat, without secrets', async () => {
  const { run, reader } = setup(), first = await reader.read(run, { ref: `cli:shed.test:${away}` });
  assert.doesNotMatch(JSON.stringify([first, run]), /ghp_0123/); assert.equal(first.device, 'Shed');
  await reader.read(run, { ref: `cli:shed.test:${away}`, search: 'photos' });
  assert.equal(run.reads.length, 1); assert.deepEqual([run.reads[0].title, run.reads[0].cli, run.reads[0].origin, run.reads[0].parts.length], ['Photo backup', 'codex', 'https://shed.test', 2]);
  assert.deepEqual((await reader.read(run, { ref: 'chat:b' })).messages.map(message => message.text), ['Plan it', 'Planned.', 'And the music?', 'Also moved.']);
  assert.equal((await reader.read(run, { ref: 'tab:tab-1' })).messages[0].text, 'disk is 80% full');
  await assert.rejects(reader.read(run, { ref: 'file:/etc/passwd' }), /ref from find/);
});

test('a long conversation is read from its end, in parts', () => {
  const messages = Array.from({ length: 40 }, (_, index) => ({ you: index % 2 === 0, text: `${index + 1} ${'x'.repeat(2000)}` })), { messages: last, earlier } = pickMessages(messages);
  assert.equal(last.at(-1).n, 40); assert.equal(earlier + last.length, 40);
  assert.equal(pickMessages(messages, { before: last[0].n }).messages.at(-1).n, last[0].n - 1);
});

test('the best match comes first, then the newest', () => {
  const items = [{ title: 'Edit dispatch', at: '1' }, { title: 'Edit dispatch v2', at: '0' }, { title: 'Other', at: '9' }];
  assert.deepEqual(ranked(items, 'edit dispatch v2').map(item => item.at), ['0', '1']); assert.equal(ranked(items, '').at(0).at, '9');
});

test('a choice between conversations carries what was said, and a lost one is still a choice', async () => {
  const { reader } = setup(), questions = bridgeQuestions([{ question: 'Which one?', options: [{ label: 'Photos', ref: `cli:${here}` }, { label: 'Gone', ref: 'cli:x' }] }]);
  const [{ options }] = await reader.previews(questions);
  assert.equal(options[0].preview.parts.length, 2); assert.equal(options[0].preview.cli, 'claude'); assert.deepEqual(options[1], { label: 'Gone', description: '' });
});

test('the tool is offered only where it can be used', () => { assert.ok(toolSet({ chats: true }).includes(chatsTool)); assert.ok(!toolSet({}).includes(chatsTool)); });
