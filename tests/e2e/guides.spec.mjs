import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect } from './fixtures.mjs';
import { exportRun } from './ui-helpers.mjs';

async function ask(page, request, input) {
  const project = (await (await request.get('/api/projects')).json()).find(item => item.name === 'Browser tool repository');
  const run = await (await request.post('/api/runs', { data: { mode: 'live', projectId: project.id, input } })).json();
  await page.goto(`/runs/${run.id}`);
  await expect.poll(async () => (await exportRun(request, run.id)).status, { timeout: 45_000 }).toBe('ready');
  return run;
}

// Follows the guide the way a reader does: press what the arrow points at.
async function follow(guide) {
  const screen = guide.frameLocator('.stage iframe'), bubble = screen.locator('#dispatch-spot b'), current = guide.locator('[aria-current=step]');
  await expect(bubble).toHaveText('Pick which orders');
  await screen.getByRole('button', { name: 'Export' }).click();
  await expect(current).toContainText('Pick which orders');
  await screen.getByLabel('Status').selectOption('Shipped');
  await expect(bubble).toHaveText('Press Export');
  await expect(screen.locator('tbody tr')).toHaveCount(3);
  await screen.getByRole('button', { name: 'Export' }).click();
  await expect(screen.getByRole('heading', { name: 'Export 3 orders' })).toBeVisible();
  await expect(bubble).toHaveText('Press Download');
  await guide.getByRole('button', { name: 'Back' }).click();
  await expect(bubble).toHaveText('Press Export');
  await expect(screen.locator('dialog')).toBeHidden();
  await guide.getByRole('button', { name: 'Next' }).click();
  await expect(bubble).toHaveText('Press Download');
  await screen.getByRole('button', { name: 'Download' }).click();
  await expect(screen.getByText('orders.xlsx saved')).toBeVisible();
  await expect(guide.getByText('✓ Done')).toBeVisible();
}

test('a guide opens beside the chat, is followed step by step, and downloads as HTML and PDF', { tag: '@run' }, async ({ page, request, context }) => {
  await ask(page, request, 'Write a guide for the person who asked for this');
  const view = page.getByRole('region', { name: 'Export your orders' }), bar = page.locator('.guide-bar');
  await follow(view.locator('iframe').contentFrame());
  const [html] = await Promise.all([page.waitForEvent('download'), bar.getByRole('link', { name: 'HTML' }).click()]);
  expect(html.suggestedFilename()).toBe('Export-your-orders.html');
  const [pdf] = await Promise.all([page.waitForEvent('download'), bar.getByRole('button', { name: 'PDF' }).click()]);
  expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe('%PDF-');
  const [tab] = await Promise.all([context.waitForEvent('page'), bar.getByRole('link', { name: 'Open in a new tab' }).click()]);
  await expect(tab.getByRole('heading', { name: 'Export your orders' })).toBeVisible();
  const copy = `${await html.path()}.html`; await html.saveAs(copy);
  await tab.context().setOffline(true); await tab.goto(pathToFileURL(copy).href); await follow(tab); await tab.close();
});

test('a follow-up changes the same guide, and one that was not wanted goes away with a click', { tag: '@run' }, async ({ page, request }) => {
  const run = await ask(page, request, 'Write a guide for the requester');
  const next = await (await request.post(`/api/runs/${run.id}/followup`, { data: { input: 'Make the guide say Save' } })).json();
  await expect.poll(async () => (await exportRun(request, next.id)).status, { timeout: 45_000 }).toBe('ready');
  await page.goto(`/runs/${next.id}`);
  await expect(page.getByRole('region', { name: 'Export your orders' }).locator('iframe').contentFrame().getByText('Press Download to save')).toBeVisible();
  await page.locator('.guide-bar').getByRole('button', { name: 'Chat' }).click();
  await expect(page.locator('.guide-card').last()).toContainText('updated 1×');
  await page.locator('.guide-card').last().getByRole('button', { name: 'Remove this guide' }).click();
  await expect(page.getByRole('region', { name: 'Export your orders' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.locator('.guide-card').last()).toBeVisible();
});

test('on a phone the guide takes the screen and Chat leads back', { tag: '@run' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ask(page, request, 'Write a guide for my team');
  await page.locator('.guide-bar').getByRole('button', { name: 'Chat' }).click();
  await page.locator('.guide-card').getByRole('button', { name: /Export your orders/ }).click();
  await expect(page.getByRole('region', { name: 'Export your orders' })).toBeVisible();
  await page.locator('.guide-bar').getByRole('button', { name: 'Chat' }).click();
  await page.locator('.guide-card .guide-open').click();
  const right = async part => { const { x, width } = await page.locator(part).last().boundingBox(); return Math.round(x + width); };
  await expect.poll(() => right('.guide-view iframe')).toBe(390);
  expect(await right('.guide-bar button')).toBeLessThanOrEqual(390);
});
