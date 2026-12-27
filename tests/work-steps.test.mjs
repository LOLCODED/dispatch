import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, failures, workSteps, workSummary } from '../web/lib/work-steps.mjs';
import { placeWork, showsSomething } from '../web/lib/work-places.mjs';
import { markWork } from '../src/work-marks.mjs';
import { commandOutcome, firstSentence } from '../web/lib/command-outcome.mjs';
import { rehypeWords } from '../web/lib/rehype-words.mjs';
import { promptIn } from '../src/terminal-prompt.mjs';

const at = seconds => new Date(Date.UTC(2026, 0, 2, 0, 0, seconds)).toISOString();
const call = (callId, name, input, seconds = 0) => ({ id: `call-${callId}`, kind: 'tool.call', callId, name, input, at: at(seconds) });
const result = (callId, output, seconds = 1, isError = false) => ({ id: `result-${callId}`, kind: 'tool.result', callId, output, isError, at: at(seconds) });

test('steps read as plain words with their time and last line', () => {
  const rows = workSteps([call('1', 'Bash', { command: 'npm test', description: 'Run the tests' }), result('1', 'one\n\u001b[32mall good\u001b[0m\n', 3), call('2', 'command', { command: `/bin/bash -lc 'git status'` }), result('2', ''), call('3', 'Read', { file_path: '/a/b/plan.md' })], true);
  assert.deepEqual(rows.map(row => row.title), ['Run the tests', 'git status', 'Read plan.md']);
  assert.deepEqual([rows[0].last, rows[0].tookMs, rows[1].command], ['all good', 3000, 'git status']);
  assert.equal(rows[2].running, true);
});

test('a command offered to the owner is left to its own card', () => {
  assert.deepEqual(workSteps([call('1', 'mcp__dispatch__dispatch_command', { command: 'sudo true' }), call('2', 'dispatch_command', { command: 'sudo true' })]), []);
});

test('a failure stays in sight only until the same command works', () => {
  const failed = [call('1', 'Bash', { command: 'make' }), result('1', 'no', 1, true)];
  assert.equal(failures(workSteps(failed)).open.size, 1);
  assert.deepEqual(workSummary(workSteps(failed)), { failed: 1, text: '0 of 1 worked' });
  assert.equal(workSummary(workSteps([...failed, call('2', 'Bash', { command: 'make' }, 2), result('2', 'ok', 3)])).text, '2 commands, all fine');
});

test('a failure the agent got past is told without alarm', () => {
  const rows = workSteps([call('1', 'Bash', { command: 'python a.py' }), result('1', 'no', 1, true), call('2', 'Bash', { command: 'python b.py' }, 2), result('2', 'ok', 3)]);
  assert.deepEqual(workSummary(rows), { failed: 0, text: '2 commands, 1 failed along the way' });
});

test('work is placed after what came before it, and an item without a time last', () => {
  const said = (key, seconds, message = 'Hello') => ({ key, type: 'message', at: at(seconds), entry: { message } });
  const places = placeWork([said('a', 2), said('b', 5)], [{ id: 1, at: at(1) }, { id: 2, at: at(2) }, { id: 3, at: at(4) }, { id: 4, at: at(9) }, { id: 5 }]);
  assert.deepEqual(places.map(({ key, items }) => [key, items.map(item => item.id)]), [['start', [1]], ['a', [2, 3]], ['b', [4, 5]]]);
  assert.equal(showsSomething(said('c', 1, '')), false);
});

test('marks count the work between messages and leave out sub-chats and offered commands', () => {
  const steps = [call('1', 'Read', {}, 1), result('1', ''), call('2', 'Bash', {}, 2), { kind: 'message', text: 'Now', at: at(3) }, call('3', 'mcp__dispatch__dispatch_command', {}, 4), call('4', 'Agent', {}, 5), { ...call('5', 'Read', {}, 6), parentId: '4' }, call('6', 'Edit', {}, 7)];
  assert.deepEqual(steps.reduce(markWork, undefined).marks, [{ at: at(1), count: 2 }, { at: at(7), count: 1 }]);
});

test('times stay short', () => { assert.deepEqual([400, 12_000, 65_000, 3_720_000].map(duration), ['0.4 s', '12 s', '1 min 5 s', '1 h 2 min']); });

test('a finished command says how it ended, and an unanswered one that it was cut off', () => {
  const said = (command, status = 'answered') => commandOutcome(command, status)?.[1];
  assert.deepEqual([said({ worked: true }), said({ worked: false }), said({ stopped: true }), said({ state: 'self' }), said({ state: 'waiting' }, 'cancelled'), said({ state: 'running' }, 'cancelled')],
    ['Done', 'It did not work', 'You stopped it', 'You ran it yourself', undefined, 'Stopped with the agent']);
});

test('a finished command is named by the first sentence of its reason', () => {
  assert.deepEqual(['This installs `smartctl`. It reads disks.', 'Restart 10.0.0.2 now', ''].map(firstSentence), ['This installs smartctl', 'Restart 10.0.0.2 now', '']);
});

test('only the end of text being written is split up', () => {
  const paragraph = text => ({ type: 'element', tagName: 'p', children: [{ type: 'text', value: text }] }), tree = { children: [paragraph('a b'), paragraph('a b'), paragraph('a b')] };
  rehypeWords()(tree);
  assert.deepEqual(tree.children.map(block => block.children.length), [1, 3, 3]);
});

test('a question at the end of the screen is noticed', () => {
  assert.equal(promptIn([[0, 0, 'Do you want to continue? [Y/n]']]), true);
  assert.equal(promptIn([[0, 0, 'Reading package lists']]), false);
});
