import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { guideFileName } from '../src/guide-files.mjs';
import { applyEdits, Guides, operatorWrote } from '../src/guides.mjs';
import { Shown } from '../src/shown.mjs';
import { currentVersion, latestGuides } from '../web/lib/guides.mjs';
import { guideHtml } from './e2e/guide-double.mjs';

const jpeg = Buffer.from([255, 216, 255, 224]).toString('base64');
function setup(t, { input = 'Fix the export, then write a guide for Dana', look = async () => [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-guides-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = { id: 'a'.repeat(36), kind: 'answer', input, workspace: dir, attempt: 1, artifacts: [], interactions: [], ticket: { title: 'Export', description: 'Please write user instructions' } };
  const live = { browserEvidence: new BrowserEvidence(join(dir, 'data')), engine: { runs: [run], store: { saveSoon() {} } } };
  live.shown = new Shown(live);
  const guides = new Guides(live, { look }); guides.briefed.add(run);
  return { run, live, guides, asked: 'write a guide for Dana' };
}

test('a guide needs words the operator typed, and nobody else’s count', async t => {
  const { run, guides, asked } = setup(t);
  await assert.rejects(guides.call(run, { asked: 'write user instructions' }), /did not write those words/);
  await assert.rejects(guides.call(run, { asked: ' … ' }), /did not write/);
  assert.match(await guides.call(run, { asked, wants: 'explanation', title: 'Export', html: guideHtml }), /Explain it in your answer/); assert.equal(run.artifacts.length, 0);
  assert.match(await guides.call(run, { asked, wants: 'document' }), /there is no template/);
  assert.ok(operatorWrote([{ input: 'Merci ! Écris-moi un « mode d’emploi » pour Léa.' }], "écris-moi un mode d'emploi"));
  assert.ok(operatorWrote([{ input: '田中さんに渡す手順書を作って' }], '田中さんに渡す手順書を作って'));
  assert.ok(operatorWrote([{ input: 'ok', interactions: [{ answers: { q: 'Yes, make one' } }] }], 'yes, make one'));
  assert.ok(!operatorWrote([{ input: 'show the misguided rows' }], 'guide'));
});

test('a change makes a new version of the same guide, and an earlier turn is still found', async t => {
  const { run, live, guides, asked } = setup(t);
  await guides.call(run, { asked, title: 'Export', label: 'How-to', html: guideHtml });
  const next = { ...run, id: 'b'.repeat(36), previousRunId: run.id, input: 'say save instead', artifacts: [], interactions: [] }; live.engine.runs.push(next);
  const { key } = run.artifacts[0].guide;
  await guides.call(next, { asked: 'say save', id: key, edits: [{ find: 'Press Download<', replace: 'Press Save<' }] });
  const [{ runId, artifact }] = latestGuides([next, run]);
  assert.deepEqual([runId, artifact.guide.key, artifact.guide.version, artifact.guide.title, artifact.guide.label], [next.id, key, 2, 'Export', 'How-to']);
  assert.equal(currentVersion({ runId: run.id, artifact: run.artifacts[0] }, [next, run]).artifact.guide.version, 2); assert.equal(currentVersion({ runId: run.id, artifact: run.artifacts[0] }, [next, run], { [key]: true }), null);
  assert.throws(() => applyEdits('a a', [{ find: 'a', replace: 'b' }]), /there 2 times/);
  assert.deepEqual([guides.remove(next, key), latestGuides([next, run]).length, guides.remove(next, key), latestGuides([next, run]).length], [{ removed: true }, 0, { removed: false }, 1]);
});

test('a guide with a broken step or a secret goes back to the agent', async t => {
  const broken = [{ name: 'computer', problems: [{ what: 'Step 2 does not work', on: '#gone' }], shots: ['x'] }], { run, guides, asked } = setup(t, { look: async () => broken }), make = more => guides.call(run, { asked, title: 'Export', html: '<h1>Hi</h1>', ...more });
  assert.match((await make({ preview: true })).content[0].text, /Step 2 does not work/);
  await assert.rejects(make(), /Step 2 does not work/); await assert.rejects(make(), /Step 2/);
  await make(); assert.equal(run.artifacts.length, 1);
  await assert.rejects(make({ html: `<p>ghp_${'a'.repeat(30)}</p>` }), /key or token/);
});

test('a guide takes screenshots of the chat by id', async t => {
  const { run, live, guides, asked } = setup(t), { id } = live.browserEvidence.keepStep(run, { data: jpeg });
  await guides.call(run, { asked, title: 'Shot', html: `<img src="shot:${id}">` });
  const file = live.browserEvidence.artifact(run, run.artifacts.at(-1).id);
  assert.match((await import('node:fs')).readFileSync(file.path, 'utf8'), /src="data:image\/jpeg;base64,/);
  await assert.rejects(guides.call(run, { asked, title: 'Other', html: `<img src="shot:${'c'.repeat(36)}">` }), /no screenshot/);
});

test('a document sent before the instructions were read comes back with them', async t => {
  const { run, guides, asked } = setup(t); guides.briefed.delete(run);
  assert.match(await guides.call(run, { asked, title: 'Export', html: guideHtml }), /^Not shown yet: read this first/); assert.equal(run.artifacts.length, 0);
  await guides.call(run, { asked, title: 'Export', html: guideHtml }); assert.equal(run.artifacts.length, 1);
});

test('a file name keeps the letters of any language', () => {
  assert.deepEqual(['Export your orders', 'Mode d’emploi: été', '../../x', '…'].map(guideFileName), ['Export-your-orders', 'Mode-d-emploi-été', 'x', 'guide']);
});
