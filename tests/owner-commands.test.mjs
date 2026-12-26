import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { choices, commandTool, OwnerCommands, withoutSecrets } from '../src/owner-commands.mjs';
import { Interactions } from '../src/interactions.mjs';
import { Terminals } from '../src/terminals.mjs';
import { toolSet } from '../src/dispatch-tools.mjs';
import { until } from './live-double.mjs';
import { temporaryDirectory } from './owner-commands-double.mjs';

// Stands in for the terminal helper: asks for a password, then ends the way the command says.
const helper = `#!/usr/bin/env node
const command = process.argv.at(-1), frame = (secret, tail) => console.log(JSON.stringify({ spans: [[0, 0, 'Password:']], secret, tail }));
frame(command.includes('sudo'));
const end = said => { frame(false, 'ran ' + command + (command.includes('leak') ? ' with ' + said : '')); process.exitCode = command.includes('fail') ? 3 : 0; process.stdin.destroy(); };
if (!command.includes('sudo') && !command.includes('wait')) end('');
let line = '';
process.stdin.on('data', data => { for (const item of String(data).trim().split('\\n')) { line += JSON.parse(item).input; if (line.includes('\\x03')) end('stop'); else if (line.endsWith('\\r')) end(line.trim().replace(/.\\x7f/g, '')); } });
`;

function setup(t, { away = false } = {}) {
  const dir = temporaryDirectory(t), steps = [], run = { id: 'run', status: 'implementing', provider: 'claude', workspace: dir, projectId: 'project' };
  writeFileSync(join(dir, 'dispatch-terminal'), helper, { mode: 0o700 });
  const engine = { event() {}, get: () => run, store: { saveSoon() {}, state: { projects: [] } } };
  const live = { engine, isAway: () => away, steps: { append: (_, step) => steps.push(step) } };
  live.interactions = new Interactions(live);
  const terminals = new Terminals(engine, dir), commands = new OwnerCommands(live), controller = new AbortController();
  commands.connect(terminals); t.after(() => terminals.close());
  const ask = command => commands.call(run, { command, reason: 'It needs you.' }, { signal: controller.signal });
  const act = (action, more) => commands.act('run', { requestId: run.interactions.at(-1).id, action, ...more });
  return { run, steps, terminals, ask, act, controller, live, commands };
}

test('the owner runs it, types the password into the shell, and the agent gets only the result', async t => {
  const { run, steps, terminals, ask, act } = setup(t), answer = ask('sudo true'), { command } = run.interactions[0];
  assert.equal(command.state, 'waiting'); assert.equal(terminals.sessions.size, 0);
  await act('run');
  await assert.rejects(act('run'), /already started/);
  await until(() => terminals.get(command.terminalId).frame);
  terminals.control(command.terminalId, { input: 'hunter22' }); terminals.control(command.terminalId, { input: '\r' });
  assert.deepEqual(await answer, { ran: true, worked: true, exitCode: 0, output: 'ran sudo true' });
  assert.equal(command.state, 'done'); assert.equal(command.terminalId, undefined); assert.equal(terminals.sessions.size, 0);
  assert.doesNotMatch(JSON.stringify([run, steps]), /hunter22/);
});

test('output that repeats the password waits for the owner, who sends it hidden or not at all', async t => {
  for (const output of [true, false]) {
    const { run, terminals, ask, act } = setup(t), answer = ask('sudo leak'), { command } = run.interactions[0];
    await act('run'); await until(() => terminals.get(command.terminalId).frame);
    terminals.control(command.terminalId, { input: 'hunteX\x7f22\r' });
    await until(() => command.state === 'review');
    assert.match(command.output, /\[HIDDEN\]/);
    await act('send', { output });
    assert.match((await answer).output, output ? /with \[HIDDEN\]/ : /kept the output/);
  }
});

test('a failure, a stop, running it elsewhere, declining and words all reach the agent as what they are', async t => {
  const { run, live, terminals, ask, act } = setup(t);
  let answer = ask('fail'); await act('run');
  assert.deepEqual([(await answer).worked, run.interactions.at(-1).command.exitCode], [false, 3]);
  answer = ask('wait'); await act('run'); await until(() => terminals.get(run.interactions.at(-1).command.terminalId).frame); await act('stop');
  assert.match((await answer).stopped, /stopped/);
  const say = text => live.interactions.answer('run', { requestId: run.interactions.at(-1).id, answers: { command: text } });
  live.browserEvidence = { attach: () => [] };
  answer = ask('one'); say(choices.self); assert.equal((await answer).ran, true);
  answer = ask('two'); say(choices.decline); assert.equal((await answer).ran, false);
  answer = ask('three'); say('Use apt instead'); assert.equal((await answer).operator, 'Use apt instead');
});

test('stopping the agent ends the command, and nobody is asked while they are away', async t => {
  const { run, terminals, ask, act, controller } = setup(t), answer = ask('wait');
  await act('run'); assert.equal(terminals.sessions.size, 1);
  controller.abort();
  await assert.rejects(answer, /cancelled/); assert.equal(terminals.sessions.size, 0);
  await assert.rejects(act('run'), /no longer waiting/); assert.equal(run.interactions[0].status, 'cancelled');
  await assert.rejects(setup(t, { away: true }).ask('true'), /away/);
});

test('a command that would not show as it runs is refused', async t => {
  const { ask } = setup(t);
  for (const command of ['', 'echo \u202egnp.exe', 'true\rrm -rf x', 'a\u200bb', 'x'.repeat(4001)]) await assert.rejects(ask(command), /command/i);
});

test('known tokens are hidden, a very short password is not searched for', () => {
  assert.deepEqual(withoutSecrets('token ghp_abcdefghijklmnopqrstuvwxyz', []), { text: 'token [REDACTED]', hidden: true });
  assert.deepEqual(withoutSecrets('all fine', ['a']), { text: 'all fine', hidden: false });
});

test('the tool is offered only where the owner can run something', () => {
  assert.ok(toolSet({ command: true }).includes(commandTool)); assert.ok(!toolSet({}).includes(commandTool));
});
