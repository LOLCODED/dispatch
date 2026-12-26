import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, openFailures, workSteps, workSummary } from '../web/lib/work-steps.mjs';
import { commandOutcome } from '../web/lib/command-outcome.mjs';
import { rehypeWords, wholeWords } from '../web/lib/rehype-words.mjs';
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
  assert.equal(openFailures(workSteps(failed)).length, 1);
  assert.deepEqual(workSummary(workSteps(failed)), { failed: 1, text: '0 of 1 worked' });
  assert.equal(workSummary(workSteps([...failed, call('2', 'Bash', { command: 'make' }, 2), result('2', 'ok', 3)])).text, '2 commands, all fine');
});

test('times stay short', () => { assert.deepEqual([400, 12_000, 65_000, 3_720_000].map(duration), ['0.4 s', '12 s', '1 min 5 s', '1 h 2 min']); });

test('a finished command says how it ended, and an unanswered one that it was cut off', () => {
  const said = (command, status = 'answered') => commandOutcome(command, status)?.[1];
  assert.deepEqual([said({ worked: true }), said({ worked: false }), said({ stopped: true }), said({ state: 'self' }), said({ state: 'waiting' }, 'cancelled'), said({ state: 'running' }, 'cancelled')],
    ['Done', 'It did not work', 'You stopped it', 'You ran it yourself', undefined, 'Stopped with the agent']);
});

test('text being written shows whole words, and only its end is split up', () => {
  assert.equal(wholeWords('The driv', 'The drive is old'), 'The ');
  assert.equal(wholeWords('The drive', 'The drive is old'), 'The drive');
  const paragraph = text => ({ type: 'element', tagName: 'p', children: [{ type: 'text', value: text }] }), tree = { children: [paragraph('a b'), paragraph('a b'), paragraph('a b')] };
  rehypeWords()(tree);
  assert.deepEqual(tree.children.map(block => block.children.length), [1, 3, 3]);
});

test('a question at the end of the screen is noticed', () => {
  assert.equal(promptIn([[0, 0, 'Do you want to continue? [Y/n]']]), true);
  assert.equal(promptIn([[0, 0, 'Reading package lists']]), false);
});
