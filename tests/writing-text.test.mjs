import test from 'node:test';
import assert from 'node:assert/strict';
import { readableSoFar, wholeWords } from '../web/lib/writing-text.mjs';

test('text being written shows whole words and never gets shorter, wherever it stops', () => {
  const target = 'The drive is\n\nold  and slow';
  const shown = Array.from({ length: target.length + 1 }, (_, end) => wholeWords(target.slice(0, end), target));
  shown.forEach((text, index) => { assert.ok(target.startsWith(text)); assert.ok(index === 0 || text.length >= shown[index - 1].length, JSON.stringify(shown[index - 1])); });
  assert.equal(wholeWords('The ', target), 'The ');
  assert.equal(wholeWords('The driv', target), 'The ');
  assert.equal(wholeWords('The drive', target), 'The drive');
});

test('a line that Markdown would still misread waits, and open bold or code is closed', () => {
  for (const [written, read] of [
    ['What happens:\n-', 'What happens:'], ['Steps:\n2. ', 'Steps:'], ['Look\n\n##', 'Look'],
    ['a **bold ', 'a **bold**'], ['a **', 'a'], ['- **bold** and `co', '- **bold** and `co`'], ['use `**` here', 'use `**` here'],
    ['Costs\n\n| a | b |\n|--', 'Costs'], ['| a | b |\n|---|---|\n| 1', '| a | b |\n|---|---|\n| 1'],
    ['```js\nconst a = `x', '```js\nconst a = `x'], ['Plain words', 'Plain words'],
  ]) assert.equal(readableSoFar(written), read);
});
