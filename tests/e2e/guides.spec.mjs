import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect } from './fixtures.mjs';
import { exportRun } from './ui-helpers.mjs';

async function start(page, request, input) {
  const project = (await (await request.get('/api/projects')).json()).find(item => item.name === 'Browser tool repository');
  const run = await (await request.post('/api/runs', { data: { mode: 'live', projectId: project.id, input } })).json();
  await page.goto(`/runs/${run.id}`);
  return run;
}

async function ask(page, request, input) {
  const run = await start(page, request, input);
  await expect.poll(async () => (await exportRun(request, run.id)).status, { timeout: 45_000 }).toBe('ready');
  await expect(page.getByText('Ready for review').first()).toBeVisible();
  return run;
}

// A finished change opens on its walkthrough; the conversation is one press away.
async function toChat(page) {
  await page.getByRole('button', { name: 'Chat', exact: true }).first().click();
  await expect(page.locator('.chat-tile')).toBeVisible();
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

const card = (page, name) => page.getByRole('article', { name }).last();
const openCard = (page, name) => card(page, name).getByRole('button', { name }).first().click();

test('a guide opens over the chat, is followed step by step, and downloads as HTML and PDF', { tag: '@run' }, async ({ page, request, context }) => {
  await ask(page, request, 'Write a guide for the person who asked for this');
  await toChat(page); await openCard(page, 'Export your orders');
  const view = page.getByRole('region', { name: 'Export your orders' });
  await follow(view.locator('iframe').contentFrame());
  const [html] = await Promise.all([page.waitForEvent('download'), view.getByRole('link', { name: 'HTML' }).click()]);
  expect(html.suggestedFilename()).toBe('Export-your-orders.html');
  const [pdf] = await Promise.all([page.waitForEvent('download'), view.getByRole('button', { name: 'PDF' }).click()]);
  expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe('%PDF-');
  const [tab] = await Promise.all([context.waitForEvent('page'), view.getByRole('link', { name: 'Open in a new tab' }).click()]);
  await expect(tab.getByRole('heading', { name: 'Export your orders' })).toBeVisible();
  const copy = `${await html.path()}.html`; await html.saveAs(copy);
  await tab.context().setOffline(true); await tab.goto(pathToFileURL(copy).href); await follow(tab); await tab.close();
});

test('a follow-up changes the same guide, and one that was not wanted goes away with a click', { tag: '@run' }, async ({ page, request }) => {
  const run = await ask(page, request, 'Write a guide for the requester');
  const next = await (await request.post(`/api/runs/${run.id}/followup`, { data: { input: 'Make the guide say Save' } })).json();
  await expect.poll(async () => (await exportRun(request, next.id)).status, { timeout: 45_000 }).toBe('ready');
  await page.goto(`/runs/${next.id}`); await toChat(page);
  await expect(card(page, 'Export your orders')).toContainText('updated 1×');
  await openCard(page, 'Export your orders');
  const view = page.getByRole('region', { name: 'Export your orders' });
  await expect(view.locator('iframe').contentFrame().getByText('Press Download to save')).toBeVisible();
  await view.getByRole('button', { name: 'Back to chat' }).click();
  await card(page, 'Export your orders').getByRole('button', { name: 'Remove this document' }).click();
  await expect(card(page, 'Export your orders')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(card(page, 'Export your orders')).toBeVisible();
});

test('a document opens over the chat on a phone, and Back to chat keeps the draft and the place', { tag: '@run' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ask(page, request, 'Write a guide and the plan for my team');
  await toChat(page);
  const draft = page.getByRole('textbox').last(); await draft.fill('One more thing');
  await openCard(page, 'Rollout plan.md');
  const view = page.getByRole('region', { name: 'Rollout plan.md' });
  await expect(view.getByRole('heading', { name: 'Week 30' })).toBeAttached();
  await expect.poll(async () => { const { x, width } = await view.getByRole('link', { name: 'Download' }).boundingBox(); return x + width <= 390; }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(draft).toHaveValue('One more thing');
  await openCard(page, 'Export your orders');
  const pdf = page.getByRole('region', { name: 'Export your orders' }).getByRole('button', { name: 'PDF' });
  await expect.poll(async () => { const { x, width } = await pdf.boundingBox(); return x + width <= 390; }).toBe(true);
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await expect(card(page, 'Rollout plan.md')).toBeVisible();
});

test('a file opened while the agent still works stays open when the work is done', { tag: '@run' }, async ({ page, request }) => {
  await start(page, request, 'Write a guide and the plan while I read');
  await openCard(page, 'Rollout plan.md');
  await expect(page.getByText('Ready for review').first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('region', { name: 'Rollout plan.md' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await expect(card(page, 'Export your orders')).toBeVisible();
});
