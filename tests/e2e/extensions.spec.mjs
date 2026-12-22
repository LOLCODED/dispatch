import { test, expect } from './fixtures.mjs';
import { exportRun } from './ui-helpers.mjs';

test('a contributed board queues one verified change and opens its run tile', { tag: '@run' }, async ({ page, request }) => {
  const projects = await (await request.get('/api/projects')).json();
  const primary = projects.find(project => project.name === 'Browser tool repository');
  const secondary = projects.find(project => project.name === 'Tracker repository');
  const configure = async (project, input) => expect((await request.post(`/api/projects/${project.id}/connectors`, { data: { sample: input } })).ok()).toBe(true);
  await configure(primary, { enabled: true });
  await configure(secondary, { enabled: true });
  const setTheme = value => request.post('/api/settings', { data: { key: 'appearance.theme', value } });
  try {
    await setTheme('dark');
    await page.goto('/');
    await page.getByRole('link', { name: 'Sample board' }).click();
    const board = page.frameLocator('iframe[title="Sample board"]');
    await expect(board.getByRole('status')).toHaveText('Current sprint · New');
    await expect(board.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(board.locator('html')).toHaveAttribute('data-primary', '#d3f66b');
    await setTheme('light');
    await expect(board.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(board.locator('html')).toHaveAttribute('data-primary', '#b7d94d');
    for (const sprint of ['Backlog', 'Past sprint', 'Future sprint', 'Current sprint']) {
      await board.getByLabel('Sprint').selectOption(sprint);
      await expect(board.getByRole('status')).toHaveText(`${sprint} · New`);
    }
    await board.getByRole('button', { name: 'Move ticket' }).click();
    await expect(board.getByText('Move to Active?')).toBeVisible();
    await expect(board.getByRole('status')).toHaveText('Current sprint · New');
    await board.getByRole('button', { name: 'Apply move' }).click();
    await expect(board.getByRole('alert')).toContainText('is switched off');
    const configuration = page.getByRole('combobox', { name: 'Board configuration' });
    const source = await configuration.getAttribute('data-value');
    await configuration.click();
    await expect(page.getByRole('option', { name: secondary.name })).toBeVisible();
    await page.keyboard.press('Escape');
    const sourceRepo = projects.find(project => project.id === source);
    await configure(sourceRepo, { enabled: true, actions: { state: true } });
    await board.getByRole('button', { name: 'Apply move' }).click();
    await expect(board.getByRole('status')).toHaveText('Current sprint · Active');

    await board.locator('#card').dragTo(board.locator('#drop'));
    const destination = page.getByRole('region', { name: 'Destination repository' });
    await destination.getByRole('button', { name: primary.name }).click();
    const runLink = page.getByRole('link', { name: 'Open run' });
    await expect(runLink).toBeVisible();
    const href = await runLink.getAttribute('href'), runId = href.split('/').at(-1);
    await expect.poll(async () => (await exportRun(request, runId)).status, { timeout: 30000 }).toBe('ready');
    await board.getByRole('button', { name: 'Send to Dispatch' }).press('Enter');
    await destination.getByRole('button', { name: secondary.name }).click();
    await expect(destination).toHaveCount(0);
    await expect(runLink).toHaveAttribute('href', href);
    const workspace = await (await request.get('/api/workspace')).json();
    expect(workspace.runs.filter(run => run.title === 'Keep invoice totals stable' && run.ticketId === 'SAMPLE-701')).toHaveLength(1);

    await runLink.click();
    const report = page.frameLocator('iframe[title="Walkthrough report"]');
    await expect(report.getByRole('region', { name: 'Behavior evidence' })).toContainText('Invoice retry uses the same rounding rule');
    await expect(report.getByRole('region', { name: 'Behavior evidence' })).toContainText('Regression check · Matched expected');
    await expect(report.getByRole('region', { name: 'Verification', exact: true })).toContainText('unit');
    await page.getByRole('button', { name: 'Sample ticket', exact: true }).click();
    await expect(page.frameLocator('iframe[title="Sample ticket"]').getByText('Ticket 701')).toBeVisible();
  } finally {
    await setTheme('system');
    await configure(primary, { enabled: false });
    await configure(secondary, { enabled: false });
  }
});
