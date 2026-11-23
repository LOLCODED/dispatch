import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StepLog } from '../src/steps.mjs';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { collectWalkthrough, renderWalkthrough, walkthroughAvailable } from '../src/walkthrough.mjs';
import { reviewComparisons, reviewVisuals } from '../src/run-review.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-walkthrough-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const steps = new StepLog(dir), browserEvidence = new BrowserEvidence(dir);
  const run = { id: 'walkthrough-fixture', attempt: 1, status: 'ready', kind: 'change', revision: 'candidate', artifacts: [] };
  function capture(tool, frame, extra) {
    const image = browserEvidence.keepStep(run, { data: Buffer.from([255, 216, 255, frame]).toString('base64') });
    const step = steps.append(run, { kind: 'browser.step', tool: `dispatch_browser_${tool}`, screenshotAfter: image.id, ...extra });
    image.stepId = step.id;
  }
  return { run, capture, read: () => collectWalkthrough(run, { steps, browserEvidence }) };
}

test('walkthrough uses successful distinct captures from the current worker attempt and checks for the saved revisions', async t => {
  const { run, capture, read } = fixture(t);
  capture('click', 1);
  run.attempt = 2;
  assert.equal(walkthroughAvailable(run), false);
  capture('navigate', 2, { url: 'https://fixture.example/secret', title: '<script>fixture</script>' });
  capture('click', 3, { error: 'Click failed' });
  capture('click', 4, { role: 'reviewer' });
  capture('click', 5);
  capture('screenshot', 5);
  run.linked = [{ projectId: 'service', revision: 'service-candidate' }];
  run.checks = [
    { status: 'passed', attempt: 1, revision: 'candidate' },
    { status: 'passed', attempt: 2, revision: 'old-candidate' },
    { status: 'passed', attempt: 2, revision: 'candidate' },
    { status: 'failed', attempt: 2, revision: 'candidate', accepted: { by: 'operator' } },
    { status: 'skipped', attempt: 2, revision: 'service-candidate', linked: 'service' },
    { status: 'passed', attempt: 2, revision: 'candidate', linked: 'service' },
  ];
  const report = await read();
  assert.deepEqual(report.frames.map(frame => frame.caption), ['Open the page', 'Activate a control']);
  assert.deepEqual(report.counts, { passed: 1, accepted: 1, skipped: 1, other: 0 });
  assert.doesNotMatch(renderWalkthrough(report), /fixture\.example|<script>|download=1/);
  assert.match(renderWalkthrough(report, { preview: true }), /Download HTML/);
  run.status = 'failed';
  assert.equal(await read(), null);
});

test('a long run keeps the opening and closing captures within the export budget', async t => {
  const { capture, read } = fixture(t);
  for (let index = 0; index < 18; index++) capture('click', index);
  const report = await read();
  assert.equal(report.shortened, true);
  assert.deepEqual(report.frames.map(frame => Buffer.from(frame.image.split(',')[1], 'base64').at(-1)), [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17]);
});

test('a ready change with no captures gets a verification report', async t => {
  const { run, read } = fixture(t);
  run.checks = [{ status: 'passed', attempt: 1, revision: run.revision }];
  const report = await read();
  assert.deepEqual(report.frames, []);
  assert.equal(report.counts.passed, 1);
  assert.match(renderWalkthrough(report, { preview: true }), /<h1>Run report<\/h1>/);
});

test('the report explains backend changes and follow-up before exposing implementation files', async t => {
  const { run, read } = fixture(t);
  run.commitSubject = 'fix(billing): round invoice totals consistently';
  run.input = 'Private operator instructions.';
  run.summary = [
    '## What changed',
    '- Invoice totals use a shared `roundToCent` rule.',
    '- Retries preserve a total of <1 cent without rounding twice.',
    '',
    '## Checks',
    'The agent saw private check output.',
    '',
    'DISPATCH_REMAINING:',
    '- Open a pull request in Dispatch.',
    '- Verify a synthetic invoice on staging.',
  ].join('\n');
  run.changedPaths = ['src/invoice.mjs', 'tests/invoice.test.mjs'];
  run.flags = { testsChanged: ['tests/invoice.test.mjs'] };
  run.linked = [{ name: 'Web app', changedPaths: ['src/invoice.jsx'], revision: 'web-tree' }];
  run.checks = [{ name: 'unit', status: 'passed', attempt: 1, revision: run.revision, output: 'Private CLI output.' }];
  const report = await read();
  for (const embedded of [false, true]) {
    const html = renderWalkthrough(report, { embedded });
    assert.match(html, /<h2 id="changes">What changed<\/h2>[\s\S]*<code>roundToCent<\/code>[\s\S]*&lt;1 cent/);
    assert.match(html, /<h2 id="verification">Verification<\/h2>/);
    assert.match(html, /<h2 id="follow-up">Follow-up noted<\/h2>[\s\S]*Verify a synthetic invoice/);
    assert.match(html, /Changed files[\s\S]*>3<\/span>[\s\S]*tests\/invoice\.test\.mjs<\/code><span>Test<\/span>[\s\S]*Web app[\s\S]*src\/invoice\.jsx/);
    assert.doesNotMatch(html, /Private (?:operator|CLI)|private check output|Open a pull request|DISPATCH_REMAINING/);
  }
});

test('the change notes omit machine addresses and paths, and use a saved subject as a fallback', async t => {
  const { run, read } = fixture(t);
  run.summary = 'Kept the [internal endpoint](https://example.test/secret) stable. Opened `app:/private` and read `/home/fixture/private.json`. Contact person@example.test.\n\nAll 5 tests in the workspace passed.';
  run.changedPaths = ['/home/fixture/private.json'];
  const html = renderWalkthrough(await read());
  assert.match(html, /Kept the internal endpoint stable/);
  assert.doesNotMatch(html, /example\.test|app:\/private|home\/fixture|All 5 tests/);
  run.summary = '';
  run.commitSubject = 'fix: preserve invoice totals';
  assert.match(renderWalkthrough(await read()), /<p>preserve invoice totals<\/p>/);
});

test('behavior evidence comes from successful checks on the saved revision', async t => {
  const { run, read } = fixture(t);
  const proof = (scope, scenario, observed) => `DISPATCH_PROOF: ${JSON.stringify({ scope, scenario, input: '<fixture>', expected: '42', observed })}`;
  run.checks = [
    { name: 'contract', status: 'passed', attempt: 1, revision: 'candidate', output: [
      'Private setup output', proof('change', 'Normalize the value', '42'), `  # ${proof('regression', 'Preserve the legacy input', '41')}`, 'DISPATCH_PROOF: invalid',
    ].join('\n') },
    { name: 'unit', status: 'passed', attempt: 1, revision: 'candidate', command: ['/bin/node', '--test', 'format.test.mjs'], output: '✔ Format fixture (0.301ms)\nℹ pass 1\nℹ fail 0' },
    { name: 'other', status: 'passed', attempt: 1, revision: 'candidate', command: ['printf'], output: '✔ Fake fixture (1ms)\nℹ pass 1\nℹ fail 0' },
    { name: 'stale', status: 'passed', attempt: 1, revision: 'old', output: proof('change', 'Stale behavior', '42') },
    { name: 'failed', status: 'failed', attempt: 1, revision: 'candidate', output: proof('regression', 'Failed behavior', '42') },
  ];
  const report = await read();
  assert.deepEqual(report.evidence.map(item => item.check), ['contract', 'unit']);
  const html = renderWalkthrough(report);
  assert.match(html, /Normalize the value[\s\S]*Matched expected[\s\S]*&lt;fixture&gt;[\s\S]*Preserve the legacy input[\s\S]*Reported mismatch/);
  assert.match(html, /Format fixture/);
  assert.doesNotMatch(html, /<fixture>|Private setup output|Fake fixture|Stale behavior|Failed behavior/);
});

test('the review prefers check visuals tied to the passed revision and exact check result', () => {
  const run = { attempt: 2, revision: 'candidate', linked: [{ projectId: 'service', revision: 'linked-candidate' }], checks: [
    { status: 'failed', attempt: 2, revision: 'candidate', artifactIds: ['failure'] },
    { status: 'passed', attempt: 1, revision: 'candidate', artifactIds: ['old'] },
    { status: 'passed', attempt: 2, revision: 'linked-candidate', linked: 'service', artifactIds: ['checked', 'stale'] },
  ] };
  const image = (id, revision, source) => ({ id, revision, source, attempt: 2, stepId: id, mimeType: 'image/png' });
  run.artifacts = [image('failure', 'candidate'), image('old', 'candidate'), image('checked', 'linked-candidate'), image('stale', 'older'), image('browser', null, 'browser')];
  assert.deepEqual(reviewVisuals(run), { kind: 'check', images: [run.artifacts[2]] });
});

test('a comparison pairs only the same screenshot, base, repository and recipe', () => {
  const baseline = { commit: 'base', repository: 'service', check: 'browser', recipe: 'recipe', status: 'failed' };
  const before = { id: 'before', name: 'test-results/menu.png', mimeType: 'image/png', revision: 'base-tree', source: 'base-check', baseline, attempt: 1 };
  const after = { id: 'after', name: before.name, mimeType: 'image/png', revision: 'linked-candidate', attempt: 2 };
  const check = { name: 'browser', status: 'passed', linked: 'service', revision: after.revision, attempt: 2, recipeDigest: 'recipe', artifactIds: [after.id] };
  const run = { projectId: 'app', baseSha: 'app-base', revision: 'candidate', attempt: 2, linked: [{ projectId: 'service', baseSha: 'base', revision: after.revision }], checks: [check], artifacts: [before, after] };
  assert.deepEqual(reviewComparisons(run), [{ before, after, check: 'browser' }]);
  for (const patch of [{ commit: 'old' }, { repository: 'app' }, { check: 'other' }, { recipe: 'changed' }]) {
    assert.deepEqual(reviewComparisons({ ...run, artifacts: [{ ...before, baseline: { ...baseline, ...patch } }, after] }), []);
  }
  assert.deepEqual(reviewComparisons({ ...run, artifacts: [before, { ...after, name: 'test-results/other.png' }] }), []);
  assert.deepEqual(reviewComparisons({ ...run, checks: [{ ...check, status: 'failed' }] }), []);
});

test('behavior evidence renders short JSON inputs and compares structured results', async t => {
  const { run, read } = fixture(t);
  run.project = { verify: true };
  const proof = record => `    DISPATCH_PROOF: ${JSON.stringify(record)}`;
  run.checks = [{ name: 'unit', status: 'passed', attempt: 1, revision: 'candidate', output: [
    proof({ scope: 'change', scenario: 'Normalize the list', input: ['sample', 'sample'], expected: { rows: ['sample'], count: 1 }, observed: { count: 1, rows: ['sample'] } }),
    proof({ scope: 'regression', scenario: 'Preserve an empty input', input: null, expected: [], observed: [] }),
    proof({ scope: 'regression', scenario: 'Missing value', input: null, expected: [] }),
    proof({ scope: 'change', scenario: 'Oversized value', input: ['x'.repeat(501)], expected: 1, observed: 1 }),
  ].join('\n') }];
  const report = await read();
  assert.deepEqual(report.evidence[0].examples.map(({ input, matched }) => [input, matched]), [['["sample","sample"]', true], ['null', true]]);
  assert.match(renderWalkthrough(report), /Normalize the list[\s\S]*Matched expected[\s\S]*&quot;rows&quot;/);
  assert.doesNotMatch(renderWalkthrough(report), /Still needs verification|Missing value|Oversized value/);
});
