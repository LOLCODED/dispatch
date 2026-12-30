import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { closingQuestion, firstLines, lastLines, plainMessage, readMessage, searchableMessage } from '../src/agent-message.mjs';
import { blockedOutcome } from '../src/cli-stream.mjs';
import { reviewExcerpt } from '../src/director-control.mjs';
import { changeFacts, describeChange } from '../src/change-summary.mjs';

const proof = (fields = {}) => `DISPATCH_PROOF: ${JSON.stringify({ scope: 'change', scenario: 'A refund keeps its reason', input: 'Send a refund with a reason', expected: 'saved', observed: 'saved', ...fields })}`;
const results = text => readMessage(text).proofs.map(item => item.result);

test('control lines leave the prose and become results, open work and a commit subject', () => {
  const message = readMessage(`Added the field.\n\n${proof()}\n- **${proof({ scope: 'regression', scenario: 'No reason' })}**\n\nMore detail.\n\nDISPATCH_REMAINING:\n- Try it on a phone\n2. Ask support\n\nDISPATCH_COMMIT: feat(refund): keep the reason\nNotes for next time:\n- none`);
  assert.equal(message.prose, 'Added the field.\n\nMore detail.');
  assert.deepEqual(message.proofs.map(({ scope, scenario, result }) => [scope, scenario, result]), [['change', 'A refund keeps its reason', 'passed'], ['regression', 'No reason', 'passed']]);
  assert.deepEqual([message.remaining, message.commits], [['Try it on a phone', 'Ask support'], ['feat(refund): keep the reason']]);
});

test('a result says only what the record proves', () => {
  assert.deepEqual(results(proof({ observed: 'Step passed, the reason is in the list' })), ['reported']);
  assert.deepEqual(results(proof({ observed: '' })), ['unproven']);
  assert.deepEqual(results(proof({ expected: { status: 200 }, observed: { status: 200 } })), ['passed']);
  assert.deepEqual(results(proof({ expected: { status: 200 }, observed: { status: 500 } })), ['failed']);
  assert.deepEqual(results(proof({ passed: false })), ['failed']);
  assert.deepEqual(results(proof({ passed: true, observed: undefined })), ['unproven']);
  assert.equal(readMessage(proof({ observed: { status: 200, items: ['a', { id: 1 }] } })).proofs[0].observed, 'status: 200, items: a, id: 1');
  assert.equal(readMessage(proof({ scope: 'other' })).proofs[0].scope, null);
});

test('no control line survives as prose, however it is written', () => {
  const lines = [
    proof().replace(': {', ' {'), `# ${proof()}`, `> ${proof()}`, `\`${proof()}\``, `All done. ${proof()} And more.`, `${proof()} ${proof()}`,
    proof().replace(/,/g, ',\n  '), `DISPATCH_PROOF:\n\`\`\`json\n${proof().slice(16)}\n\`\`\``, `DISPATCH_PROOF:`, 'DISPATCH_PROOF: it works', 'DISPATCH_PROOF: {"scope":"change","scenario":"cut o', 'DISPATCH_PROOF: {"scenario":"a "quoted" word"}',
    'DISPATCH_PROOF: {"scope":"change",\n"scenario":"never closed"', `DISPATCH_PROOF: {"scenario":"${'x'.repeat(30_000)}"}`, 'DISPATCH_PROOF: []', 'DISPATCH_FUTURE: {"a":1}', '**DISPATCH_FUTURE:** x', 'DISPATCH_ANSWERED', 'DISPATCH_PLAN', 'Done. DISPATCH_COMMIT: fix: x', '1. DISPATCH_COMMIT: fix: x',
  ];
  for (const line of lines) for (const text of [line, `Before.\n\n${line}\n\nAfter.`]) {
    const { prose } = readMessage(text);
    assert.doesNotMatch(prose, /DISPATCH_|scenario|"a"/, line.slice(0, 80));
    assert.doesNotMatch(plainMessage(text), /DISPATCH_|scenario/, line.slice(0, 80));
    if (text !== line) assert.match(prose, /^Before\.[\s\S]*After\.$/, line.slice(0, 80));
  }
  assert.equal(readMessage(lines[4]).prose, 'All done.\nAnd more.');
  assert.equal(readMessage(lines[5]).proofs.length, 2);
  assert.deepEqual(results(lines[6]), ['passed']); assert.deepEqual(results(lines[7]), ['passed']);
});

test('a control line inside a list, a question or another control line is still taken out', () => {
  const listed = readMessage(`DISPATCH_REMAINING:\n- Ask support\n- Try a phone. ${proof()}\n\nThat is all. DISPATCH_COMMIT: fix: x`);
  assert.deepEqual([listed.remaining, listed.prose, listed.commits, listed.proofs.length], [['Ask support', 'Try a phone.'], 'That is all.', ['fix: x'], 1]);
  assert.deepEqual(readMessage(`DISPATCH_REMAINING:\n- One ${proof()}\n- Two`).prose, '- Two');
  assert.deepEqual(readMessage('DISPATCH_REMAINING: The rest DISPATCH_COMMIT: fix: x').remaining, ['The rest']);
  assert.equal(readMessage('DISPATCH_BLOCKED: Which one? DISPATCH_COMMIT: fix: x').question, 'Which one?');
  assert.deepEqual(readMessage('DISPATCH_REMAINING:\n- One\n\n- Two\n\nThanks for reading.'), { ...readMessage('Thanks for reading.'), remaining: ['One', 'Two'], markers: new Set(['REMAINING']) });
  assert.deepEqual(readMessage('Done. DISPATCH_COMMIT: fix: x, see `DISPATCH_PROOF:` for more').prose, 'Done.');
});

test('a record that cannot be read is said, and does not take the next one or the prose with it', () => {
  for (const broken of ['DISPATCH_PROOF: {"scenario":"a "quoted" word"}', 'DISPATCH_PROOF: {"scope":"change","scenario":"cut o', 'DISPATCH_PROOF: it works', 'DISPATCH_PROOF: {"scope":"change"}'])
    assert.deepEqual(results(`${broken}\n${proof()}\n\nAfter.`), ['unreadable', 'passed'], broken);
});

test('a message being written never flashes a half-written line', () => {
  const text = `Done.\n\n${proof()}\n\nThe end.\nDISPATCH_COMMIT: feat: x`;
  for (let length = 1; length <= text.length; length++) {
    const { prose, proofs } = readMessage(text.slice(0, length), { streaming: true });
    assert.doesNotMatch(prose, /DISP|scenario|feat/, text.slice(0, length).slice(-40));
    assert.ok(proofs.every(item => item.result === 'passed'), text.slice(0, length).slice(-40));
  }
});

test('code blocks and sentences about a marker stay as written', () => {
  const code = `Print this:\n\n\`\`\`js\n${proof()}\nDISPATCH_COMMIT: x\n\`\`\`\n\nThe \`DISPATCH_PROOF: {}\` line is for dispatch.\n\`DISPATCH_REMAINING:\` starts a list.\nSet DISPATCH_DATA_DIR to move it.\n- \`DISPATCH_CONCURRENCY\`: how many tasks`;
  const message = readMessage(code);
  assert.equal(message.prose, code); assert.deepEqual([message.proofs, message.commits], [[], []]);
});

test('a question ends where the next control line starts, and only it decides that a turn is blocked', () => {
  const text = `Half done.\n\nDISPATCH_BLOCKED: Which policy?\n1. Strict\n2. Loose\n\n${proof()}\nDISPATCH_REMAINING: The rest`;
  assert.equal(readMessage(text).question, 'Which policy?\n1. Strict\n2. Loose');
  assert.equal(plainMessage(text), 'Half done.\n\nWhich policy?\n1. Strict\n2. Loose');
  assert.equal(blockedOutcome(text), 'blocked'); assert.equal(blockedOutcome('```\nDISPATCH_BLOCKED: x\n```'), 'completed');
});

test('what only the operator can do is a list of its own, however the agent marked it', () => {
  const message = readMessage('Built it.\n\nDISPATCH_REMAINING:\n- Add the sounds\n- You: sign in to the store\n- **Operator:** try the jump\n\nDISPATCH_YOURS:\n- Play it on a phone\n- none\n\nDISPATCH_COMMIT: feat: x');
  assert.deepEqual(message.remaining, ['Add the sounds']);
  assert.deepEqual(message.yours, ['Play it on a phone', 'sign in to the store', 'try the jump']);
  assert.equal(message.prose, 'Built it.');
  assert.deepEqual(readMessage('DISPATCH_REMAINING:\n- Your account page needs a title').remaining, ['Your account page needs a title']);
  assert.equal(readMessage('Done. DISPATCH_YOURS: Try it').yours[0], 'Try it');
});

test('a shortened message is cut between lines, so no half record is left', () => {
  const text = `Start\n${proof()}\nEnd`;
  assert.equal(firstLines(text, 60), 'Start'); assert.equal(lastLines(text, 30), 'End'); assert.equal(lastLines('one long line', 4), ''); assert.equal(firstLines('short', 60), 'short');
});

test('titles, search and pull requests read the words, never the control lines', () => {
  const summary = `${proof()}\n\n- Refunds keep a reason\n\nDISPATCH_COMMIT: feat: x`, run = { id: 'r', kind: 'answer', title: 'Refunds', summary, checks: [], baseSha: 'a', headSha: 'b' };
  assert.equal(reviewExcerpt(run), '- Refunds keep a reason');
  assert.equal(searchableMessage(summary), '- Refunds keep a reason\nA refund keeps its reason\nsaved');
  assert.equal(changeFacts(run).summary, '- Refunds keep a reason');
  assert.doesNotMatch(describeChange(changeFacts(run)).body, /DISPATCH_|scenario/);
});

test('only the shared reader looks for result lines, so no screen or message can skip it', () => {
  const root = join(import.meta.dirname, '..'), allowed = new Set(['src/agent-message.mjs', 'src/remaining.mjs', 'src/conventional-commit.mjs', 'src/verification.mjs', 'src/walkthrough-notes.mjs']);
  const files = ['src', 'web'].flatMap(folder => readdirSync(join(root, folder), { recursive: true }).filter(name => /\.(?:mjs|jsx?)$/.test(name)).map(name => join(folder, name)));
  const reading = files.filter(name => /(?:\/\^|split\(\/|match\(\/|search\(\/|startsWith\(')[^\n]{0,40}DISPATCH_(?:PROOF|REMAINING|COMMIT|BLOCKED|\()/.test(readFileSync(join(root, name), 'utf8')) && !allowed.has(name));
  assert.deepEqual(reading, []);
});

test('the question a report ends on is found before its notes, and nothing else counts as one', () => {
  const report = 'Three looks are ready.\n\n- **A. Glass:** clear.\n- **B. Print:** loud.\n\n**Which look do you want: A, B or a mix?** I will write it into `PLAN.md`, then ask before building.\n\nDISPATCH_REMAINING:\n- You: pick a look.\n\nNotes for next time:\n- Is this kept?';
  assert.equal(closingQuestion(report), 'Which look do you want: A, B or a mix?');
  assert.equal(closingQuestion('Done in v1.2. Should `PLAN.md` be the only copy?'), 'Should `PLAN.md` be the only copy?');
  for (const text of ['', 'Done.', 'Why did it fail? The key was missing.\n\nIt works now.', 'See https://example.com/?a=1 for more.', '```\nready?\n```']) assert.equal(closingQuestion(text), null, text);
});
