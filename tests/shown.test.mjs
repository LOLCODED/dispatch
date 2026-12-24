import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { bridgeQuestions } from '../src/dispatch-tools.mjs';
import { DispatchToolCalls } from '../src/tool-calls.mjs';
import { packPage, Shown } from '../src/shown.mjs';
import { shownPage } from '../src/shown-page.mjs';
import { answerFrom, shownKind, waitingIds } from '../web/lib/shown.mjs';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-shown-')), workspace = join(dir, 'work');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(workspace, 'shots'), { recursive: true });
  writeFileSync(join(workspace, 'shots/look.png'), 'picture'); writeFileSync(join(workspace, 'shots/clip.mp4'), 'video'); writeFileSync(join(dir, 'outside.mjs'), 'secret'); writeFileSync(join(dir, 'outside.png'), 'far');
  writeFileSync(join(workspace, 'app.mjs'), 'one\ntwo\nthree\nfour');
  const evidence = new BrowserEvidence(join(dir, 'data')), run = { id: 'a'.repeat(36), workspace, attempt: 1, artifacts: [] };
  const shown = new Shown({ browserEvidence: evidence, engine: { store: { saveSoon() {} } } });
  return { dir, workspace, run, shown, read: artifact => readFileSync(join(evidence.directory(run), artifact.id + artifact.extension), 'utf8') };
}

test('pictures, video and code are kept as copies the operator can open', async t => {
  const { run, shown, read } = setup(t);
  await shown.call(run, { items: [{ path: 'shots/look.png', caption: 'Look A' }, { path: 'shots/clip.mp4' }, { path: 'app.mjs', lines: '2-3' }] });
  assert.deepEqual(run.artifacts.map(shownKind), ['image', 'video', 'code']);
  const [picture, , code] = run.artifacts;
  assert.deepEqual([picture.caption, read(picture), code.name, code.first, read(code)], ['Look A', 'picture', 'app.mjs', 2, 'two\nthree']);
});

test('a picture may be anywhere, but the text of a file outside the chat is not shown', async t => {
  const { dir, run, shown } = setup(t);
  await shown.keep(run, { path: join(dir, 'outside.png') });
  await assert.rejects(shown.keep(run, { path: '../outside.mjs' }), /outside this chat/);
  await assert.rejects(shown.keep(run, { path: 'gone.png' }), /no file at gone.png/);
  await assert.rejects(shown.keep(run, { path: 'app.mjs', lines: '9' }), /between 1 and 4/);
});

test('a page packs the files next to it and takes nothing from elsewhere', async t => {
  const { workspace, run, shown, read } = setup(t);
  writeFileSync(join(workspace, 'page.html'), `<img src="shots/look.png"><style>a{background:url('shots/look.png')}</style><a href="https://example.com/x.png">x</a>`);
  const page = await shown.keep(run, { path: 'page.html' }), text = read(page), data = `data:image/png;base64,${Buffer.from('picture').toString('base64')}`;
  assert.equal(shownKind(page), 'page');
  assert.ok(text.includes(`src="${data}"`) && text.includes(`url('${data}')`) && text.includes('https://example.com/x.png'));
  await assert.rejects(packPage('<img src="../outside.png">', workspace), /not next to it/);
  assert.match(shownPage('<html><head><title>x</title></head></html>'), /<head><style>.*<title>x/s);
  assert.match(shownPage('<p>x</p>'), /^<!doctype html>.*<p>x<\/p><\/body>/s);
});

test('a question shows its files and one picture for each option, also when it only names a file', async t => {
  const { run, shown } = setup(t);
  const [asked] = await shown.questions(run, bridgeQuestions([{ question: 'Which look?', show: [{ path: 'shots/clip.mp4' }], options: [{ label: 'A', show: 'shots/look.png' }, { label: 'B' }] }]));
  assert.deepEqual([asked.shows, asked.options[0].showId, asked.options[1].showId, asked.show], [[run.artifacts[0].id], run.artifacts[1].id, undefined, undefined]);
  const [named] = await shown.questions(run, [{ id: 'q', question: 'Which look? In-game comparison: shots/look.png (A on the left). See https://example.com/other.png or gone.png.' }]);
  assert.deepEqual(named.shows, [run.artifacts[2].id]);
  assert.deepEqual([...waitingIds({ interactions: [{ status: 'pending', questions: [asked] }, { status: 'answered', questions: [named] }] })], [run.artifacts[0].id, run.artifacts[1].id]);
});

test('an answer from a page picks the option it names or becomes the written answer', () => {
  const options = [{ label: 'Warm (Recommended)' }, { label: 'Cold' }];
  assert.deepEqual([answerFrom('warm', options), answerFrom('Cold', options), answerFrom('gravity 12', options)], [{ choice: 'Warm (Recommended)' }, { choice: 'Cold' }, { written: 'gravity 12' }]);
});

test('a connector tool hands over files to show, and a missing one does not break its answer', async t => {
  const { run, shown } = setup(t), steps = [], files = [{ path: 'shots/look.png' }];
  const live = { shown, steps: { append: (_, step) => steps.push(step) }, connectors: { connectorOfTool: () => null, callTool: async () => ({ count: 2, show: files }) } }, calls = new DispatchToolCalls(live);
  calls.connectorCall = () => live.connectors.callTool();
  const tools = [{ name: 'charts_show', kind: 'connector' }], ask = async () => JSON.parse((await calls.call(run, 'charts_show', {}, { tools })).content[0].text);
  assert.deepEqual([await ask(), run.artifacts.length], [{ count: 2, shown: 'Shown to the operator: look.png.' }, 1]);
  files[0] = { path: 'gone.png' };
  assert.deepEqual(await ask(), { count: 2, shown: 'Not shown: There is no file at gone.png.' });
});
