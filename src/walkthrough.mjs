import { readFile } from 'node:fs/promises';
import { checkCounts, reviewableChange, reviewChecks, reviewComparisons, reviewVisuals } from './run-review.mjs';
import { walkthroughNotes } from './walkthrough-notes.mjs';
import { verificationEvidence } from './verification.mjs';

const frameLimit = 12;
const captions = new Map([
  ['navigate', 'Open the page'],
  ['click', 'Activate a control'],
  ['type', 'Enter text'],
  ['select', 'Choose an option'],
  ['press', 'Use the keyboard'],
  ['hover', 'Hover over a control'],
  ['resize', 'Change the viewport'],
  ['scroll', 'Scroll the page'],
  ['back', 'Return to the previous page'],
  ['screenshot', 'Capture the page'],
]);
export function walkthroughAvailable(run) {
  return reviewableChange(run) && reviewVisuals(run).images.length > 0;
}

async function browserCaptures(run, images, { steps }) {
  const artifacts = new Map(images.map(artifact => [artifact.id, artifact]));
  const captures = [], seen = new Set();
  for await (const line of steps.lines(run.id)) {
    if (!line.includes('"browser.step"')) continue;
    let step;
    try { step = JSON.parse(line); } catch { continue; }
    if (step.kind !== 'browser.step' || step.error || step.turn?.role !== 'worker' || step.turn.attempt !== run.attempt) continue;
    const caption = captions.get(step.tool?.replace(/^dispatch_browser_/, ''));
    const artifact = artifacts.get(step.screenshotAfter);
    if (!caption || !artifact || artifact.stepId !== step.id || seen.has(artifact.sha256)) continue;
    captures.push({ caption, artifact });
    if (artifact.sha256) seen.add(artifact.sha256);
  }
  return captures;
}

export async function collectWalkthrough(run, live) {
  if (!reviewableChange(run)) return null;
  const { kind, images } = reviewVisuals(run);
  const comparisons = [], paired = new Set();
  for (const { before, after, check } of reviewComparisons(run)) {
    if (comparisons.length === frameLimit / 2) break;
    if (paired.has(after.id)) continue;
    const beforeImage = await inlineImage(run, before, live), afterImage = await inlineImage(run, after, live);
    if (!beforeImage || !afterImage) continue;
    comparisons.push({ check, before: beforeImage, after: afterImage, base: before.baseline.commit, beforeStatus: before.baseline.status, candidate: after.revision });
    paired.add(after.id);
  }
  const candidates = kind === 'check' ? images.filter(artifact => !paired.has(artifact.id)).map(artifact => ({ caption: 'Screenshot from a passing check', artifact })) : images.length ? await browserCaptures(run, images, live) : [];
  const captures = candidates.flatMap(({ caption, artifact }) => {
    if (artifact.size > 1_000_000) return [];
    return live.browserEvidence.artifact(run, artifact.id) ? [{ caption, artifact }] : [];
  });
  const remaining = frameLimit - comparisons.length * 2;
  const shortened = captures.length > remaining;
  const selected = remaining && shortened ? [...captures.slice(0, remaining / 2), ...captures.slice(-remaining / 2)] : captures.slice(0, remaining);
  const frames = [];
  for (const { caption, artifact } of selected) {
    const image = await inlineImage(run, artifact, live);
    if (image) frames.push({ caption, image, check: kind === 'check' ? artifact.check : null, revision: artifact.revision });
  }
  const checks = reviewChecks(run);
  return {
    frames, comparisons, kind, shortened, checks, counts: checkCounts(checks), evidence: verificationEvidence(checks.map(check => {
      if (!check.reusedFrom) return check;
      const origin = live.engine?.runs.find(item => item.id === check.reusedFrom.runId);
      const prior = origin?.checks.find(item => item.attempt === check.reusedFrom.attempt && item.finishedAt === check.reusedFrom.finishedAt &&
        item.name === check.name && item.status === 'passed' && !item.accepted && item.revision === check.revision &&
        item.recipeDigest === check.recipeDigest && item.linked === check.linked);
      return prior ?? check;
    })),
    verificationRequested: run.project?.verify === true && !run.asIs,
    ...walkthroughNotes(run),
    commit: run.headSha, revision: run.revision, historical: Boolean(run.supersededBy),
  };
}

async function inlineImage(run, artifact, live) {
  if (artifact.size > 1_000_000) return null;
  const file = live.browserEvidence.artifact(run, artifact.id);
  if (!file) return null;
  const bytes = await readFile(file.path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  return bytes?.length && bytes.length <= 1_000_000 ? `data:${file.mimeType};base64,${bytes.toString('base64')}` : null;
}

export const walkthroughPolicy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const short = value => escapeHtml(value?.slice(0, 12));
const inlineText = value => escapeHtml(value).replace(/`([^`]+)`/g, '<code>$1</code>');
const noteList = items => `<ul class="notes-list">${items.map(item => `<li>${inlineText(item)}</li>`).join('')}</ul>`;
const checkOutcome = check => check.accepted ? 'Base failure accepted' : ({
  passed: 'Passed', skipped: 'Skipped by policy', failed: 'Failed',
})[check.status] ?? 'Other outcome';

function changeSection(notes) {
  if (!notes.length) return '';
  return `<section aria-labelledby="changes">
    <h2 id="changes">What changed</h2>
    ${notes.map(note => note.items ? noteList(note.items) : `<p>${inlineText(note.text)}</p>`).join('')}
  </section>`;
}

function filesSection(groups) {
  if (!groups.length) return '';
  const count = groups.reduce((total, group) => total + group.count, 0);
  return `<section aria-labelledby="files">
    <h2 id="files">Changed files <span class="file-count">${count}</span></h2>
    ${groups.map(group => `<div class="file-group">
      ${groups.length > 1 ? `<h3>${escapeHtml(group.name)}</h3>` : ''}
      <ul class="files">${group.files.map(file => `<li><code>${escapeHtml(file.path)}</code>${file.test ? '<span>Test</span>' : ''}</li>`).join('')}</ul>
      ${group.count > group.files.length ? `<p>${group.count - group.files.length} more files.</p>` : ''}
    </div>`).join('')}
  </section>`;
}

function behaviorSection(evidence, requested) {
  if (!evidence.length && !requested) return '';
  return `<section aria-labelledby="behavior">
    <h2 id="behavior">Behavior evidence</h2>
    ${!evidence.length ? '<p>Scenario evidence was unavailable for this change.</p>' : evidence.map(item => `<div class="evidence-group">
      <h3>${escapeHtml(item.check)}</h3>
      <p>Tested tree <code title="${escapeHtml(item.revision)}">${short(item.revision)}</code></p>
      ${item.examples.map(example => `<article class="example">
        <h4>${escapeHtml(example.scenario)}</h4>
        <p class="scenario-label">${example.scope === 'regression' ? 'Regression check' : 'Changed behavior'} · ${example.matched ? 'Matched expected' : 'Reported mismatch'}</p>
        <dl class="example-values">
          <div><dt>Input</dt><dd>${inlineText(example.input || '(empty)')}</dd></div>
          <div><dt>Expected</dt><dd>${inlineText(example.expected || '(empty)')}</dd></div>
          <div><dt>Observed</dt><dd>${inlineText(example.observed || '(empty)')}</dd></div>
        </dl>
      </article>`).join('')}
      ${item.scenarios.length ? `<ul class="checks">${item.scenarios.map(scenario => `<li><span>${inlineText(scenario)}</span><span class="outcome passed">Passed</span></li>`).join('')}</ul>` : ''}
    </div>`).join('')}
  </section>`;
}

function uncoveredScenarios(evidence, requested) {
  if (!requested) return [];
  const covered = new Set(evidence.flatMap(item => item.examples.filter(example => example.matched).map(example => example.scope)));
  return [
    ...(!covered.has('change') ? ['Confirm the changed behavior with an expected and observed result tied to the tested tree.'] : []),
    ...(!covered.has('regression') ? ['Confirm a nearby regression case with an expected and observed result tied to the tested tree.'] : []),
  ];
}

function comparisonSection(comparisons) {
  if (!comparisons.length) return '';
  return `<section aria-labelledby="comparison">
    <h2 id="comparison">Before and after</h2>
    <p>The same browser check captured these states on the base commit and the tested change.</p>
    ${comparisons.map(item => `<article class="comparison">
      <h3>${escapeHtml(item.check)}</h3>
      <div class="pair">
        <figure><figcaption><strong>Before</strong><span>Base <code>${short(item.base)}</code> · Check ${item.beforeStatus === 'passed' ? 'passed' : 'failed'}</span></figcaption><img src="${item.before}" alt="Browser state on the base commit"></figure>
        <figure><figcaption><strong>After</strong><span>Tree <code>${short(item.candidate)}</code> · Check passed</span></figcaption><img src="${item.after}" alt="Browser state on the tested change"></figure>
      </div>
    </article>`).join('')}
  </section>`;
}

export function renderWalkthrough({ frames, comparisons, kind, shortened, checks, counts, notes, followUps, fileGroups, evidence, verificationRequested, commit, revision, historical }, { preview = false, embedded = false } = {}) {
  const unverified = uncoveredScenarios(evidence, verificationRequested);
  const visual = Boolean(frames.length || comparisons.length);
  const title = visual ? 'Visual walkthrough' : 'Run report';
  const totals = [
    [counts.passed, 'Passed'],
    [counts.skipped, 'Skipped by policy'],
    [counts.accepted, 'Base failures accepted'],
    [counts.other, 'Other outcomes'],
  ].filter(([count]) => count > 0);
  const heading = `<h1>${title}</h1>`;
  const download = preview ? '<a class="download" href="?download=1" download>Download HTML</a>' : '';
  const brand = '<span class="brand"><svg viewBox="0 0 40 40" aria-hidden="true"><rect x="1" y="1" width="38" height="38" rx="10" fill="#b7d94d"/><path d="M12 28 28 12M13 12h15v15" fill="none" stroke="#202718" stroke-width="3"/></svg>dispatch</span>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${walkthroughPolicy}">
  <title>${title} · dispatch</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, sans-serif; color: #222820; background: #f1f2eb; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { width: min(64rem, calc(100% - 2rem)); margin: clamp(1rem, 3vw, 2rem) auto 3rem; }
    header, section { padding: clamp(1rem, 2.5vw, 1.5rem); border: 1px solid #ced3c5; border-radius: .5rem; background: #fafbf6; }
    header { border-top: 3px solid #a0bd40; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .9rem; }
    .brand { display: inline-flex; align-items: center; gap: .5rem; font-weight: 700; }
    .brand svg { width: 1.45rem; height: 1.45rem; }
    h1 { margin: 0; font-size: clamp(1.8rem, 5vw, 2.65rem); letter-spacing: -.045em; line-height: 1.1; }
    .embedded .toolbar { margin-bottom: 0; }
    .embedded h1 { font-size: clamp(1.2rem, 4vw, 1.65rem); letter-spacing: -.025em; }
    h2 { margin: 0; font-size: 1.2rem; }
    h3 { margin: 0 0 .5rem; font-size: .95rem; overflow-wrap: anywhere; }
    p { max-width: 72ch; margin: .45rem 0 0; color: #596252; line-height: 1.5; }
    .notes-list { margin: .55rem 0 0; padding-left: 1.25rem; color: #596252; line-height: 1.5; }
    .notes-list li + li { margin-top: .3rem; }
    p, li { overflow-wrap: anywhere; }
    .revision, .share-note { font-size: .82rem; }
    code { display: inline-block; border-radius: .25rem; padding: .13rem .32rem; background: #e5e8de; font-size: .82em; }
    .download { border-radius: .35rem; padding: .45rem .65rem; color: #202718; background: #b7d94d; font-size: .85rem; font-weight: 650; text-decoration: none; }
    .download:hover, .download:focus-visible { background: #a9cb40; }
    section { margin-top: .8rem; }
    dl { display: flex; flex-wrap: wrap; gap: .4rem; margin: .7rem 0; }
    dl div { display: flex; align-items: baseline; gap: .35rem; padding: .24rem .55rem; border-radius: .3rem; background: #e5e8de; font-size: .82rem; }
    dd { order: -1; margin: 0; font-weight: 700; }
    .checks { list-style: none; padding: 0; margin: 0; }
    .checks li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem 1rem; padding: .45rem 0; border-top: 1px solid #ced3c5; font-size: .85rem; overflow-wrap: anywhere; }
    .outcome { color: #596252; }
    .passed { color: #376319; font-weight: 650; }
    .file-count { margin-left: .3rem; padding: .12rem .45rem; border-radius: .25rem; background: #e5e8de; color: #596252; font-size: .8rem; }
    .file-group { margin-top: .6rem; }
    .files { list-style: none; margin: 0; padding: 0; }
    .files li { display: flex; align-items: baseline; flex-wrap: wrap; gap: .35rem .65rem; padding: .3rem 0; }
    .files li span { color: #596252; font-size: .8rem; }
    .evidence-group { margin-top: .8rem; }
    .example { padding: .65rem .75rem; margin-top: .55rem; border: 1px solid #ced3c5; border-radius: .35rem; }
    .example h4 { margin: 0; font-size: .9rem; overflow-wrap: anywhere; }
    .scenario-label { font-size: .8rem; }
    .example-values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .example-values div { display: block; overflow-wrap: anywhere; }
    .example-values dt { color: #596252; }
    .comparison { margin-top: .9rem; }
    .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem; align-items: start; }
    .frames { display: grid; gap: .7rem; margin: .7rem 0 0; padding-left: 1.45rem; }
    .frames li::marker { color: #596252; font-weight: 650; }
    figure { margin: 0; overflow: hidden; border: 1px solid #ced3c5; border-radius: .4rem; background: #f1f2eb; }
    figcaption { display: flex; flex-wrap: wrap; align-items: baseline; gap: .25rem .6rem; padding: .55rem .7rem; color: #222820; background: #fafbf6; font-size: .85rem; }
    figcaption span { color: #596252; font-size: .8rem; }
    img { display: block; max-width: 100%; max-height: 38rem; height: auto; margin: 0 auto; object-fit: contain; }
    @media (max-width: 34rem) { .pair, .example-values { grid-template-columns: minmax(0, 1fr); } }
    @media print { .download, .share-note { display: none; } figure { break-inside: avoid; } }
  </style>
</head>
<body>
  <main>
    <header${embedded ? ' class="embedded"' : ''}>
      <div class="toolbar">${embedded ? heading : brand}${download}</div>
      ${embedded ? '' : `${heading}
      <p class="revision">Tested ${commit ? 'commit' : 'tree'} <code title="${escapeHtml(commit || revision)}">${short(commit || revision)}</code></p>`}
      ${historical ? '<p>A newer run continued this task.</p>' : ''}
      ${preview ? '<p class="share-note">Review the report before sharing.</p>' : ''}
    </header>
    ${changeSection(notes)}
    ${comparisonSection(comparisons)}
    ${behaviorSection(evidence, verificationRequested)}
    <section aria-labelledby="verification">
      <h2 id="verification">Verification</h2>
      ${totals.length ? `<dl>${totals.map(([count, label]) => `<div><dt>${label}</dt><dd>${count}</dd></div>`).join('')}</dl>` : '<p>No check results were recorded for the saved candidate revisions.</p>'}
      <ul class="checks">${checks.filter(check => check.name).map(check => `<li><span>${escapeHtml(check.name)}</span><span class="outcome${check.status === 'passed' ? ' passed' : ''}">${checkOutcome(check)}</span></li>`).join('')}</ul>
    </section>
    ${unverified.length ? `<section aria-labelledby="more-verification"><h2 id="more-verification">Still needs verification</h2>${noteList(unverified)}</section>` : ''}
    ${followUps.length ? `<section aria-labelledby="follow-up"><h2 id="follow-up">Follow-up noted</h2>${noteList(followUps)}</section>` : ''}
    ${filesSection(fileGroups)}
    ${frames.length ? `<section aria-labelledby="screenshots">
      <h2 id="screenshots">${kind === 'check' ? 'Check screenshots' : 'Browser steps'}</h2>
      <p>${kind === 'check' ? 'Screenshots saved by passing checks on the tested change.' : 'Browser observations from the final implementation attempt. A tree label identifies the workspace revision captured by that step.'}</p>
      ${shortened ? '<p>Showing the first and last recorded screenshots.</p>' : ''}
      <ol class="frames">${frames.map(({ caption, image, check, revision }) => `<li><figure><figcaption><strong>${caption}</strong>${check ? `<span>${escapeHtml(check)}</span>` : ''}<span>${revision ? `Tree <code title="${escapeHtml(revision)}">${short(revision)}</code>` : 'Revision unavailable'}</span></figcaption><img src="${image}" alt="Captured browser state"></figure></li>`).join('\n')}</ol>
    </section>` : ''}
  </main>
</body>
</html>`;
}
