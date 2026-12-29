import assert from 'node:assert/strict';
import test from 'node:test';
import { Handoffs, handoffTool } from '../src/handoffs.mjs';
import { installedTools } from '../src/devices/tools.mjs';
import { toolSet } from '../src/dispatch-tools.mjs';
import { missingThere, pickupCommand } from '../web/lib/handoff.mjs';
import { liveFixture, settle, until } from './live-double.mjs';
import { execFileSync } from 'node:child_process';

const origin = 'https://shed.test', shed = { name: 'Shed', origin, online: true, access: ['run', 'manage'], runs: 'full', staysOn: true, platform: 'darwin', tools: ['Xcode'], providers: [{ id: 'claude', ready: true }, { id: 'codex', ready: false }], models: [{ provider: 'claude', model: 'opus' }], repositories: ['example.com/team/app'] };

async function setup(t, { rows = {} } = {}) {
  const fixture = await liveFixture(t), { live, engine, project } = fixture, submitted = [], acts = [], tabs = [], records = [];
  const servers = { overview: () => [shed], nameOf: () => 'Shed', submit: async input => { submitted.push(input); }, row: id => rows.next?.(id), chats: () => submitted.map(({ id }) => ({ id, online: true, state: 'sent', progress: rows.view ?? null })), act: async (id, input) => { acts.push([id, input.kind]); } };
  const sync = { details: { read: async () => ({ platform: 'linux', tools: ['Docker'], providers: [], models: [], repositories: [] }) }, threads: () => ({ records }) };
  live.handoffs = new Handoffs({ live, servers, sync, device: { name: 'PC' }, wait: async () => {}, terminals: { start: async (input, { name }) => { tabs.push({ ...input, name }); return { id: 'tab-1' }; }, list: () => [{ id: 'tab-1', status: 'running' }] } });
  const run = await settle(engine, await live.create({ projectId: project.id, input: 'Fix the app', kind: 'change' }));
  const offer = more => live.handoffs.call(run, { action: 'offer', title: 'Build the iOS app', prompt: 'Build it and report.', where: 'device', device: 'shed', reason: 'It has Xcode.', ...more });
  return { ...fixture, run, handoffs: live.handoffs, offer, submitted, acts, tabs, records, last: () => live.handoffs.list().at(-1) };
}

test('the agent sees what every device has before it chooses one', async t => {
  const { handoffs, run } = await setup(t), { here, devices } = await handoffs.call(run, { action: 'places' });
  assert.equal(here.name, 'PC'); assert.deepEqual([devices[0].system, devices[0].tools, devices[0].providers, devices[0].models], ['darwin', ['Xcode'], ['claude'], ['claude/opus']]);
});

test('an offer sends nothing; sending goes once, with what the owner changed', async t => {
  const { run, handoffs, offer, submitted, last } = await setup(t); await offer();
  assert.equal(submitted.length, 0); assert.deepEqual([last().state, last().origin, last().execution?.provider], ['offered', origin, run.execution.provider]);
  const { id } = last(); await handoffs.act(id, { action: 'send', where: 'device', origin, prompt: 'Build it twice.', execution: { provider: 'claude', model: 'opus' } });
  assert.deepEqual([submitted[0].id, submitted[0].input, submitted[0].execution.model], [id, 'Build it twice.', 'opus']); assert.equal(last().progress.name, 'Shed');
  await assert.rejects(handoffs.act(id, { action: 'send', where: 'device', origin, prompt: 'x' }), /already sent/); assert.equal(submitted.length, 1);
});

test('a refused send leaves the card to try again', async t => {
  const { handoffs, offer, last } = await setup(t); await offer();
  handoffs.servers.submit = async () => { throw new Error('Shed is off'); };
  await assert.rejects(handoffs.act(last().id, { action: 'send', where: 'device', origin, prompt: 'x' }), /Shed is off/); assert.equal(last().state, 'offered');
});

test('a missing repository is cloned once the device says that it lacks it', async t => {
  let looks = 0; const { handoffs, offer, acts, last } = await setup(t, { rows: { next: () => looks++ < 2 ? { state: 'sent' } : { state: 'sent', progress: { phase: 'blocked', blocked: { clone: true } } } } }); await offer();
  const { id } = last(); await handoffs.act(id, { action: 'send', where: 'device', origin, prompt: 'x', clone: true });
  await until(() => acts.length); assert.deepEqual(acts, [[id, 'clone']]);
});

test('the answer comes back, and the chat carries on from it', async t => {
  const { engine, handoffs, offer, records, last } = await setup(t); await offer();
  const { id } = last(); await handoffs.act(id, { action: 'send', where: 'device', origin, prompt: 'x' });
  await assert.rejects(handoffs.act(id, { action: 'return' }), /no answer yet/);
  records.push({ kind: 'turn', id, body: { status: 'blocked', answer: 'Sign it?' } });
  assert.deepEqual([last().progress.status, last().progress.answer], ['asks', 'Sign it?']);
  Object.assign(records[0].body, { status: 'ready', answer: 'Built.' });
  assert.deepEqual([last().progress.status, last().progress.answer, last().progress.href], ['done', 'Built.', `/shared/${id}`]);
  const { runId } = await handoffs.act(id, { action: 'return' }), next = engine.runs.find(item => item.id === runId);
  assert.match(next.input, new RegExp(`chat:${id}`)); assert.equal(last().returned, true); await settle(engine, next);
});

test('it can also go to a new chat or a CLI tab here', async t => {
  const { engine, handoffs, offer, tabs, last, project } = await setup(t); await offer({ where: 'chat', device: undefined });
  await handoffs.act(last().id, { action: 'send', where: 'chat', prompt: 'Do it here.' }); await until(() => last().progress.status === 'done');
  assert.ok(engine.runs.some(run => run.input === 'Do it here.' && run.projectId === project.id));
  await offer({ where: 'cli', device: undefined }); const { id } = last();
  await assert.rejects(handoffs.act(id, { action: 'send', where: 'cli', prompt: 'x', execution: { provider: 'cursor' } }), /Claude Code or Codex/);
  await handoffs.act(id, { action: 'send', where: 'cli', prompt: 'Do it there.', execution: { provider: 'codex', model: 'gpt' } });
  assert.deepEqual([tabs[0].profile, tabs[0].prompt, tabs[0].model, tabs[0].name, last().progress.status], ['codex', 'Do it there.', 'gpt', 'Build the iOS app', 'open']);
});

test('what is missing there comes with a way past it', () => {
  const kinds = (execution, remote, more) => missingThere({ server: { ...shed, ...more }, execution, remote }).map(item => [item.kind, item.use?.provider]);
  assert.deepEqual(kinds({ provider: 'claude', model: 'opus' }, 'example.com/team/app'), []);
  assert.deepEqual(kinds({ provider: 'codex', model: 'gpt' }, 'example.com/team/web'), [['provider', 'claude'], ['repository', undefined]]);
  assert.deepEqual(kinds({ provider: 'claude', model: 'haiku' }, null, { online: false }), [['offline', undefined], ['model', 'claude']]);
});

test('the line for a device without dispatch survives any shell text', () => {
  const prompt = `It's "$HOME" \`id\` $(id)\n-- end`, line = pickupCommand({ prompt, execution: { provider: 'claude', model: 'opus' } });
  assert.equal(execFileSync('/bin/sh', ['-c', `claude() { printf %s "$4"; }; ${line}`], { encoding: 'utf8' }), prompt);
  assert.match(pickupCommand({ prompt, execution: { provider: 'codex' }, remote: 'example.com/team/app' }), /^git clone 'https:\/\/example\.com\/team\/app' && cd 'app' && codex -- /);
});

test('tools are found by looking, and the tool is offered only where it can be used', () => {
  assert.deepEqual(installedTools({ path: '/bin:relative', exists: path => ['/Applications/Xcode.app', '/bin/docker'].includes(path) }), ['Xcode', 'Docker']);
  assert.ok(toolSet({ handoff: true }).includes(handoffTool)); assert.ok(!toolSet({}).includes(handoffTool));
});
