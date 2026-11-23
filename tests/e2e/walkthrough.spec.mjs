import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from './fixtures.mjs';
import { exportRun, readyRun, view } from './ui-helpers.mjs';

const reportOf = page => page.frameLocator('iframe[title="Walkthrough report"]');

test('a stakeholder can open the support request walkthrough offline', { tag: '@run' }, async ({ page, browser, request }, testInfo) => {
  const projects = await (await request.get('/api/projects')).json();
  const project = projects.find(item => item.name === 'Browser tool repository');
  const response = await request.post('/api/runs', { data: {
    projectId: project.id, input: 'Add a confirmation after submitting a support request\nInternal fixture note <script>excluded</script>',
  } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await expect.poll(async () => (await exportRun(request, id)).status, { timeout: 60000 }).toBe('ready');
  await page.goto(`/runs/${id}`);

  const preview = reportOf(page);
  await expect(preview.getByRole('heading', { name: 'Visual walkthrough' })).toBeVisible();
  await expect(preview.getByText('Review the report before sharing.')).toBeVisible();
  await expect(preview.locator('figcaption strong')).toHaveText(['Open the page', 'Enter text', 'Activate a control']);
  const revision = (await exportRun(request, id)).revision;
  await expect(preview.locator('figcaption code')).toHaveText(Array(3).fill(revision.slice(0, 12)));
  await expect(preview.getByRole('definition')).toHaveText('1');

  const downloadStarted = page.waitForEvent('download');
  await preview.getByRole('link', { name: 'Download HTML' }).click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toBe('visual-walkthrough.html');
  const path = testInfo.outputPath('support-request-walkthrough.html');
  await download.saveAs(path);
  const html = await readFile(path, 'utf8');
  for (const internal of ['Internal fixture note', 'fixture-only', 'Replace a broken keyboard', '<script', '127.0.0.1', project.repositoryPath]) expect(html).not.toContain(internal);

  const offline = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 } });
  try {
    const recipient = await offline.newPage();
    await recipient.goto(pathToFileURL(path).href);
    await expect(recipient.getByRole('heading', { name: 'Browser steps' })).toBeVisible();
    await expect(recipient.getByRole('link')).toHaveCount(0);
    const images = recipient.getByRole('img');
    await expect(images).toHaveCount(3);
    await expect.poll(() => images.evaluateAll(nodes => nodes.every(node => node.complete && node.naturalWidth > 0))).toBe(true);
    expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await offline.close();
  }
  await testInfo.attach('Support request walkthrough', { path, contentType: 'text/html' });
});

test('a change without screenshots explains its behavior and open verification in the report', { tag: '@run' }, async ({ page, request, browser }, testInfo) => {
  const projects = await (await request.get('/api/projects')).json();
  const project = projects.find(item => item.name === 'Browser tool repository');
  await page.goto(`/admin/projects/${project.id}`);
  await page.getByRole('tab', { name: /^Extras/ }).click();
  await expect(page.getByRole('switch', { name: 'Verify changed behavior' })).toBeChecked();
  await request.post('/api/providers', { data: { id: 'claude', enabled: true } });
  await request.post('/api/models/refresh', { data: {} });
  const response = await request.post('/api/runs', { data: { projectId: project.id, input: 'Keep invoice totals stable\nPrivate fixture instructions', execution: { provider: 'claude', model: 'opus' } } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  try {
    await expect.poll(async () => (await exportRun(request, id)).status, { timeout: 30000 }).toBe('ready');
  } finally {
    await request.post('/api/providers', { data: { id: 'claude', enabled: false } });
  }
  await page.goto(`/runs/${id}`);
  const report = reportOf(page);
  await expect(report.getByRole('heading', { name: 'Run report' })).toBeVisible();
  await expect(report.getByRole('region', { name: 'What changed' })).toContainText('Invoice retries reuse the same rounded total.');
  await expect(report.getByRole('region', { name: 'Follow-up noted' })).toHaveText(/Verify a synthetic invoice on staging\./);
  await expect(report.getByRole('region', { name: /^Changed files/ })).toContainText('rule.txt');
  const evidence = report.getByRole('region', { name: 'Behavior evidence' });
  await expect(evidence).toContainText('Invoice retry uses the same rounding rule');
  await expect(evidence).toContainText('Regression check · Matched expected');
  await expect(evidence).toContainText('ObservedReuse totals rounded to cents.');
  await expect(report.getByRole('img')).toHaveCount(0);
  const downloadStarted = page.waitForEvent('download');
  await report.getByRole('link', { name: 'Download HTML' }).click();
  const download = await downloadStarted;
  const path = testInfo.outputPath('invoice-run-report.html');
  await download.saveAs(path);
  expect(download.suggestedFilename()).toBe('run-report.html');
  expect(await readFile(path, 'utf8')).not.toMatch(/Private fixture instructions|Open a pull request|Internal check note/);
  const offline = await browser.newContext({ offline: true });
  try {
    const recipient = await offline.newPage();
    await recipient.goto(pathToFileURL(path).href);
    await expect(recipient.getByRole('region', { name: 'What changed' })).toContainText('Invoice retries reuse the same rounded total.');
    await expect(recipient.getByRole('region', { name: 'Verification' })).toContainText('unit');
    await expect(recipient.getByRole('region', { name: 'Follow-up noted' })).toContainText('Verify a synthetic invoice on staging.');
  } finally { await offline.close(); }
});

test('the finished result opens the walkthrough with one handoff and typed follow-up', { tag: '@run' }, async ({ page, request }) => {
  const run = await readyRun(request, 'Review the checked result');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/runs/${run.id}`);
  const result = page.getByRole('region', { name: 'Review result' });
  await expect(result.getByRole('heading', { name: 'What changed' })).toBeVisible();
  await expect(result).toContainText('Local change complete.');
  await expect(result.getByRole('button', { name: 'View recorded checks' })).toHaveText('2 checks passed');
  await expect(result).toContainText(run.headSha.slice(0, 8));
  const report = reportOf(page);
  await expect(report.getByRole('heading', { name: 'Check screenshots' })).toBeVisible();
  await expect(report.locator('figcaption')).toContainText('Screenshot from a passing check');
  await expect(page.getByRole('region', { name: 'Chat', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Land on a branch', exact: true })).toHaveCount(1);
  await result.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Land on a branch' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Land this task' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  expect(run.remaining.items).toEqual(['Consider another viewport.']);
  await result.getByRole('button', { name: 'Ask for changes' }).click();
  const chat = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(chat.getByText(/How should .* continue\?/)).toHaveCount(0);
  await chat.getByRole('textbox').fill('Please verify the menu at 1024px.');
  await view(page, 'Walkthrough');
  await expect(report.getByRole('heading', { name: 'Check screenshots' })).toBeVisible();
  await view(page, 'Chat');
  await expect(chat.getByRole('textbox')).toHaveValue('Please verify the menu at 1024px.');
});

test('a browser check that replayed on the base shows before and after evidence', { tag: '@run' }, async ({ page, request }) => {
  const projects = await (await request.get('/api/projects')).json();
  const registered = await request.post('/api/projects', { data: {
    name: 'Comparison repository', repositoryPath: join(dirname(projects[0].repositoryPath), 'comparison'), baseBranch: 'main', confirmed: true,
    setup: [{ id: 'dependencies', command: process.execPath, args: ['-e', `require('node:fs').symlinkSync(${JSON.stringify(join(process.cwd(), 'node_modules'))}, 'node_modules')`] }],
    validation: [{ id: 'browser', command: process.execPath, args: ['browser-check.mjs'], timeoutSeconds: 30 }],
  } });
  expect(registered.ok()).toBe(true);
  const project = await registered.json();
  const response = await request.post('/api/runs', { data: { projectId: project.id, input: 'Fix the clipped menu' } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await expect.poll(async () => (await exportRun(request, id)).status, { timeout: 30000 }).toBe('ready');
  const run = await exportRun(request, id);
  expect(run.artifacts.filter(item => item.source === 'base-check')).toHaveLength(1);
  await page.goto(`/runs/${id}`);
  const report = reportOf(page);
  const comparison = report.getByRole('region', { name: 'Before and after' });
  await expect(comparison.locator('figcaption')).toHaveText([new RegExp(`Before.*${run.baseSha.slice(0, 12)}.*Check failed`), new RegExp(`After.*${run.revision.slice(0, 12)}.*Check passed`)]);
  await expect(comparison.getByRole('img')).toHaveCount(2);
  await expect.poll(() => comparison.getByRole('img').evaluateAll(nodes => nodes.every(node => node.complete && node.naturalWidth === 420))).toBe(true);
  await expect(report.getByRole('heading', { name: 'Check screenshots' })).toHaveCount(0);
});
