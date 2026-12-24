import test from 'node:test';
import assert from 'node:assert/strict';
import { chatCommands, commandToken, matchingCommands, parseCommand } from '../web/lib/commands.mjs';

test('/todo keeps multi-line text; /forget stays single-line; other text is not a command', () => {
  assert.deepEqual(parseCommand('/todo Fix header\nKeep mobile'), { name: 'todo', text: 'Fix header\nKeep mobile' });
  assert.deepEqual(parseCommand('/todo'), { name: 'todo', text: '' });
  assert.deepEqual(parseCommand('/forget prisma'), { name: 'forget', text: 'prisma' });
  assert.equal(parseCommand('/forget a\nb'), null);
  assert.equal(parseCommand('/todos now'), null);
  assert.equal(parseCommand('/task Fix header'), null);
  assert.equal(parseCommand('please /todo this'), null);
});

test('commandToken splits a recognised command from the text around it', () => {
  assert.deepEqual(commandToken('  /todo Fix header'), { lead: '  ', name: '/todo', rest: ' Fix header' });
  assert.deepEqual(commandToken('/forget'), { lead: '', name: '/forget', rest: '' });
  assert.equal(commandToken('/todos now'), null);
  assert.equal(commandToken('/forget a\nb'), null);
});

test('commandToken colours only the commands a box can act on', () => {
  assert.equal(commandToken('/workflow every morning').name, '/workflow');
  assert.equal(commandToken('/workflow every morning', ['todo', 'forget']), null);
  assert.equal(commandToken('/todo later', []), null);
});

test('matchingCommands lists what a box offers while the command is being typed', () => {
  const names = (text, offered = ['todo', 'widget', 'workflow', 'forget']) => matchingCommands(text, offered).map(command => command.name);
  assert.deepEqual(names('/'), ['todo', 'widget', 'workflow', 'forget']);
  assert.deepEqual(names('/W'), ['widget', 'workflow']);
  assert.deepEqual(names('/', ['todo', 'forget']), ['todo', 'forget']);
  for (const text of ['', '/x', '/todo ', '/todo later', '/usr/bin', 'and/or', 'fix /']) assert.deepEqual(names(text), []);
});

test('a chat offers /widget only when its agent may change Home', () => {
  assert.deepEqual(chatCommands({ director: true, kind: 'answer', readOnly: false }), ['todo', 'widget', 'forget']);
  assert.deepEqual(chatCommands({ director: true, kind: 'change' }), ['todo', 'widget', 'forget']);
  for (const run of [{ kind: 'change' }, { director: true, kind: 'answer', readOnly: true }, { director: true, kind: 'answer' }]) assert.deepEqual(chatCommands(run), ['todo', 'forget']);
});
