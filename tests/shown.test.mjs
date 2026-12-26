import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { bridgeQuestions } from '../src/dispatch-tools.mjs';
import { frameThemes } from '../src/frame-tokens.mjs';
import { checkPage } from '../src/page-check.mjs';
import { Interactions } from '../src/interactions.mjs';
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
  const shown = new Shown({ browserEvidence: evidence, engine: { store: { saveSoon() {} } } }, { check: async () => ({ checked: true, problems: [], pictures: [] }) });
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

test('a page of the chat is saved as one file that works without dispatch', async t => {
  const { run, shown } = setup(t), later = { id: 'b'.repeat(36), previousRunId: run.id, artifacts: [] };
  shown.live.engine.runs = [later, run];
  await assert.rejects(shown.call(later, { save: 'Plan' }), /not shown a page yet/);
  await shown.call(run, { items: [{ html: '<p>old</p>', caption: 'Plan' }, { html: '<p>new</p><script>dispatch.answer("x")</script>', caption: 'Plan' }] });
  const path = /Saved as (.+\.html):/.exec(await shown.call(later, { save: ' plan ' }))[1], html = readFileSync(path, 'utf8');
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  assert.ok(html.includes('<p>new</p>') && html.includes('<title>Plan</title>') && !html.includes('postMessage'));
  for (const { background } of Object.values(frameThemes)) assert.ok(html.includes(`--background:${background}`));
  const alone = await checkPage(html);
  assert.deepEqual(alone.problems, []);
  await assert.rejects(shown.call(later, { save: 'Other' }), /Pages: “Plan”/);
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

test('a page with problems goes back to the agent with its picture, twice at most', async t => {
  const { run, shown } = setup(t), picture = { type: 'image', data: 'x', mimeType: 'image/jpeg' };
  shown.check = async () => ({ checked: true, problems: ['Text is cut off'], pictures: [picture] });
  const calls = new DispatchToolCalls({ shown }), show = more => calls.call(run, 'dispatch_show', { items: [{ html: '<p>x</p>' }], ...more }, { tools: [{ name: 'dispatch_show', kind: 'show' }] });
  assert.deepEqual([(await show({ preview: true })).content[1], run.artifacts.length], [picture, 0]);
  const refused = await show();
  assert.deepEqual([refused.isError, refused.content[1], /cut off/.test(refused.content[0].text)], [true, picture, true]);
  assert.deepEqual([(await show()).isError, (await show()).isError, run.artifacts.length, (await show()).isError], [true, false, 1, true]);
});

test('the agent looks at each version of a page before the operator sees it', async t => {
  const { run, shown } = setup(t), picture = { type: 'image', data: 'x', mimeType: 'image/jpeg' }, one = { html: '<p>1</p>' }, two = { html: '<p>2</p>' };
  shown.check = async () => ({ checked: true, problems: [], pictures: [picture] });
  await assert.rejects(shown.call(run, { items: [one, two] }), error => /have not looked at it/.test(error.message) && error.content.length === 4);
  assert.equal(run.artifacts?.length ?? 0, 0);
  await shown.call(run, { items: [one, two] });
  await shown.call(run, { items: [one], preview: true });
  await shown.questions(run, [{ question: 'Which?', show: [one] }, { question: 'And?', show: [two] }]);
  assert.equal(run.artifacts.length, 4);
  await assert.rejects(shown.call(run, { items: [{ html: '<p>1, changed</p>' }] }), /have not looked at it/);
  await shown.showAll(run, [{ html: '<p>from a connector</p>' }]);
});

test('a good page beside a bad one does not keep the chat stuck', async t => {
  const { run, shown } = setup(t), items = [{ html: '<p>good</p>' }, { html: '<p>bad</p>' }];
  shown.check = async text => ({ checked: true, problems: text.includes('bad') ? ['Text is cut off'] : [], pictures: [] });
  for (const attempt of [1, 2]) await assert.rejects(shown.call(run, { items }), /cut off/, `attempt ${attempt}`);
  await shown.call(run, { items });
  assert.equal(run.artifacts.length, 2);
});

test('a look described in words is sampled before it is built, and a picked one is not questioned', async () => {
  const run = { id: 'r1', status: 'implementing', artifacts: [], events: [], attempt: 1 }, engine = { get: () => run, event() {}, store: { saveSoon() {} } }, interactions = new Interactions({ engine, browserEvidence: { attach: () => [] } });
  const looks = { id: 'look', question: 'Which look?', options: [{ label: 'Clean', showId: 'a' }, { label: 'Rough', showId: 'b' }] }, words = { id: 'name', question: 'Which name?', options: [{ label: 'One' }] };
  const ask = async answers => { const asked = interactions.request(run, { kind: 'question', questions: [looks, words] }, new AbortController().signal); interactions.answer('r1', { requestId: run.interactions.at(-1).id, answers }); return (await asked).answers; };
  const own = await ask({ look: 'more like bricks, maybe', name: 'Two' });
  assert.match(own.look.answers[0], /^more like bricks, maybe\n[^]*ask again with pictures/); assert.equal(own.name.answers[0], 'Two');
  assert.equal(run.interactions.at(-1).answers.look, 'more like bricks, maybe');
  assert.equal((await ask({ look: 'Clean', name: 'One' })).look.answers[0], 'Clean');
});

test('the check sees what a person could not see, read or press', { timeout: 60_000 }, async () => {
  const good = await checkPage('<h1>Two looks</h1><div class="grid"><div class="card">One</div><div class="card">Two</div></div><button class="primary">Use this</button>');
  assert.deepEqual([good.checked, good.problems, good.pictures.length], [true, [], 2]);
  const { problems } = await checkPage(`<div style="width:900px">Wide</div><p style="color:#222;background:#333">Dark</p><div style="width:40px;overflow:hidden;white-space:nowrap">A long label</div>
    <div style="position:relative;height:40px"><button>Under</button><div style="position:absolute;inset:0;background:var(--card)"></div></div><img src="https://example.com/a.png"><script>missing()</script>`);
  for (const wanted of [/scrolls sideways/, /hard to read.*Dark/, /cut off.*A long label/, /covered.*Under/, /did not load/, /missing is not defined/]) assert.ok(problems.some(line => wanted.test(line)), `${wanted} in ${problems.join(' | ')}`);
});

test('the colours used for the check are the ones dispatch has', () => {
  const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8'), block = start => css.slice(css.indexOf(start), css.indexOf('}', css.indexOf(start)));
  for (const [theme, start] of [['light', '\n:root {'], ['dark', '\n.dark {']]) for (const [name, value] of Object.entries(frameThemes[theme])) if (block(start).includes(`--${name}:`)) assert.ok(block(start).includes(`--${name}:${value};`), `${theme} ${name}`);
});
