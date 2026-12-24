import { test, expect } from './fixtures.mjs';
import { exportRun } from './ui-helpers.mjs';

async function fillsItsTile(page, title) {
  const frame = page.locator(`iframe[title="${title}"]`), body = page.locator('.tile-body', { has: frame });
  await expect.poll(async () => { const [inner, outer] = [await frame.boundingBox(), await body.boundingBox()]; return Math.abs(inner.height - outer.height) + Math.abs(inner.width - outer.width); }).toBeLessThan(2);
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(200);
}

async function dragsAcross(page, title) {
  const gutter = page.getByRole('separator', { name: 'Resize tiles' }), frame = await page.locator(`iframe[title="${title}"]`).boundingBox(), from = await gutter.boundingBox();
  const before = Number(await gutter.getAttribute('aria-valuenow')), inside = frame.x + frame.width / 2;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(inside, frame.y + frame.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs(Number(await gutter.getAttribute('aria-valuenow')) - before)).toBeGreaterThan(5);
}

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
    const configuration = page.getByRole('combobox', { name: 'Connection' });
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
    const tile = page.frameLocator('iframe[title="Sample ticket"]');
    await expect(tile.getByText('Ticket 701')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Sample ticket' })).toContainText('Sample ticket');
    expect((await page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Sample ticket' }).locator('svg').boundingBox()).height).toBe(28);
    await fillsItsTile(page, 'Sample ticket');
    await tile.getByRole('button', { name: 'Mention too much' }).click();
    await expect(tile.getByRole('status')).toHaveText('Give 1 to 2000 characters of text.');
    let sent = 0;
    page.on('request', sending => { if (sending.method() === 'POST' && /followup|respond|messages/.test(sending.url())) sent++; });
    await tile.getByRole('button', { name: 'Mention', exact: true }).click();
    await expect(tile.getByRole('status')).toHaveText('added');
    await expect(page.locator('.run-composer textarea')).toHaveValue('Look at ticket 701\n');
    await tile.getByRole('button', { name: 'Mention a picture' }).click();
    await expect(page.getByRole('list', { name: 'Pasted images' }).getByRole('img')).toHaveCount(1);
    await expect(page.locator('.run-composer textarea')).toHaveValue('Look at ticket 701\nAt the marked spot\n');
    expect(sent).toBe(0);
    await tile.getByRole('button', { name: 'Read media' }).click();
    await expect(tile.getByRole('status')).toHaveText('video/mp4 true 2 opened');
    await tile.getByRole('button', { name: 'Follow' }).click();
    await expect(tile.getByRole('status')).toHaveText('01234');
    await page.locator('.run-composer textarea').fill('A page that redraws keeps the stream');
    await expect(tile.getByRole('status')).toHaveText('ended 1');
    await dragsAcross(page, 'Sample ticket');
    await page.route('/api/workspace', async route => route.fulfill({ json: { ...await (await route.fetch()).json(), desktop: true } }));
    await page.reload();
    const toggle = page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Sample ticket' });
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    await expect(tile.getByText('Ticket 701')).toBeVisible();
    await fillsItsTile(page, 'Sample ticket');
  } finally {
    await setTheme('system');
    await configure(primary, { enabled: false });
    await configure(secondary, { enabled: false });
  }
});
