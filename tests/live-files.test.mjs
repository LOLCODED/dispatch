import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { lineChanges } from '../src/line-changes.mjs';
import { fileChanges } from '../src/live-files.mjs';
import { paragraphsIn, separatedIn } from '../src/office-text.mjs';
import { Shown, shownFiles } from '../src/shown.mjs';
import { zipEntries } from '../src/zip.mjs';

const fixture = name => new URL(`./fixtures/office/${name}`, import.meta.url), excel = name => readFileSync(fixture(`${name}.xlsx`));
const letter = lines => zipEntries([{ name: 'word/document.xml', data: `<w:document><w:body>${lines.map(line => `<w:p><w:pPr/><w:r><w:t xml:space="preserve">${line}</w:t></w:r></w:p>`).join('')}</w:body></w:document>` }]);

function setup(t, access = 'worktrees') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dispatch-live-'))), workspace = join(dir, 'work');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(workspace); copyFileSync(fixture('budget-before.xlsx'), join(workspace, 'budget.xlsx')); writeFileSync(join(dir, 'outside.txt'), 'far');
  const run = { id: 'a'.repeat(36), workspace, status: 'ready', artifacts: [] }, engine = { runs: [run], get: () => run, store: { saveSoon() {} } };
  const shown = new Shown({ browserEvidence: new BrowserEvidence(join(dir, 'data')), engine, runAccess: () => access }, { check: async () => ({ problems: [], pictures: [] }) });
  return { dir, run, engine, shown, book: join(workspace, 'budget.xlsx'), follow: path => shown.call(run, { items: [{ path, live: true }] }) };
}

test('a workbook saved by a real program shows which cells changed, also below a new row', () => {
  const { sheets, changes } = fileChanges(excel('budget-before'), excel('budget-after'), '.xlsx'), [budget, notes] = sheets;
  assert.deepEqual([budget.name, notes.name, notes.changes, changes], ['Budget', 'Notes', 0, budget.changes]);
  assert.deepEqual(budget.rows.flatMap(row => row.cells.filter(cell => cell.was !== undefined).map(cell => [cell.at, cell.was, cell.text])), [['C4', '71', '38'], ['C5', '95', '60'], ['C8', '380', '300'], ['C9', '0', '103']]);
  assert.deepEqual(budget.rows.filter(row => row.type === 'added').map(row => row.cells.map(cell => cell.text)), [['Bus pass', '0', '45']]);
});

test('documents, tables and text are compared line by line', () => {
  assert.deepEqual(paragraphsIn(letter(['Dear Sam &amp; Kim,', '', 'Monday'])), ['Dear Sam & Kim,', '', 'Monday']);
  const { lines } = fileChanges(letter(['Dear Sam,', 'Monday']), letter(['Dear Sam,', 'Tuesday']), '.docx');
  assert.deepEqual(lines.map(line => [line.type, line.text]), [['same', 'Dear Sam,'], ['removed', 'Monday'], ['added', 'Tuesday']]);
  assert.deepEqual(separatedIn('name;note\n"a;b";"say ""hi"""\n', ';')[0].rows.map(row => row.cells), [['name', 'note'], ['a;b', 'say "hi"']]);
  assert.throws(() => fileChanges(excel('budget-before'), excel('budget-after').subarray(0, 800), '.xlsx'), /not complete yet/);
  assert.throws(() => fileChanges(Buffer.from('a\0b'), Buffer.from('a'), '.bin'), /cannot show changes/);
  const steps = lineChanges(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd']);
  assert.deepEqual(steps.map(step => step.type), ['same', 'removed', 'same', 'added', 'same']);
});

test('a file is followed from its first showing, undone and put back', async t => {
  const { run, shown, book, follow } = setup(t);
  assert.match(await follow('budget.xlsx'), /watch budget.xlsx change/);
  const [{ id }] = run.artifacts;
  copyFileSync(fixture('budget-after.xlsx'), book); await follow('budget.xlsx');
  assert.equal(run.artifacts.length, 1);
  const { changes } = await shown.files.view(run.id, id); assert.ok(changes > 0);
  run.status = 'implementing';
  assert.equal((await shown.files.view(run.id, id)).working, true); await assert.rejects(shown.files.act(run.id, id, 'undo'), /still working/);
  run.status = 'ready';
  const undone = await shown.files.act(run.id, id, 'undo');
  assert.deepEqual([undone.undone, undone.changes, readFileSync(book).equals(excel('budget-before'))], [true, 0, true]);
  await assert.rejects(shown.files.act(run.id, id, 'undo'), /Nothing has changed/);
  assert.equal((await shown.files.act(run.id, id, 'redo')).changes, changes); assert.ok(readFileSync(book).equals(excel('budget-after')));
  await assert.rejects(shown.files.act(run.id, id, 'redo'), /cannot be put back/);
  assert.equal(shownFiles(run)[0].live, true);
});

test('a file outside of what the agent may read is not followed, and a link put in its place is not either', async t => {
  const { dir, run, shown, book, follow } = setup(t);
  await assert.rejects(follow(join(dir, 'outside.txt')), /outside this chat/); await assert.rejects(follow('missing.txt'), /Make it first/);
  await follow('budget.xlsx'); unlinkSync(book); symlinkSync(join(dir, 'outside.txt'), book);
  assert.equal((await shown.files.view(run.id, run.artifacts[0].id)).gone, true);
  await assert.rejects(shown.files.act(run.id, run.artifacts[0].id, 'undo'), /no longer there/); assert.equal(readFileSync(join(dir, 'outside.txt'), 'utf8'), 'far');
});
