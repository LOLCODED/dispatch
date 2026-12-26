import { test, expect } from './fixtures.mjs';

const at = new Date().toISOString();
const page1 = { id: 'b1b1b1b1-0000-4000-8000-000000000001', name: 'Page', caption: 'Three looks', extension: '.html', mimeType: 'text/html', size: 200, source: 'shown', attempt: 1, capturedAt: at };
const chat = { id: 'aaa', createdAt: at, updatedAt: at, mode: 'live', kind: 'answer', conversational: true, ownerAccess: true, director: true, provider: 'claude', execution: { provider: 'claude', model: 'opus' }, access: 'full', sessionId: 's', status: 'ready', title: 'Looks', input: 'Show me three looks', summary: 'Here are three looks.', project: { name: 'Workspace' }, events: [{ id: 'm1', at, kind: 'message', message: 'Here are three looks.' }], interactions: [], checks: [], artifacts: [page1], usage: {}, reviews: [], workerTurns: [] };

async function open(page, request, run) {
  const original = await (await request.get('/api/workspace')).json();
  await page.route('/api/workspace', route => route.fulfill({ json: { ...original, desktop: true, runs: [run], tasks: [], board: {}, sessions: [], workflows: [] } }));
  await page.route('/api/runs/aaa/history', route => route.fulfill({ json: [] }));
  await page.route('/api/runs/aaa/steps*', route => route.fulfill({ json: { steps: [], next: null, total: 0 } }));
  await page.route('/api/runs/aaa/artifacts/*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Three looks</h1>' }));
  await page.route('/api/runs/aaa/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.goto('/chat/aaa');
}

for (const [size, viewport, colorScheme] of [['wide', { width: 1200, height: 800 }, 'dark'], ['phone', { width: 390, height: 780 }, 'light']]) test(`a page can be shared as a Claude artifact, after what was already typed (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await open(page, request, chat);
  const share = page.getByRole('button', { name: 'Share as a Claude artifact', exact: true }), message = page.locator('.composer-bar textarea, textarea').last();
  await message.fill('One more thing.');
  await share.click();
  await expect(message).toHaveValue(/^One more thing\.\nPublish “Three looks” as a private Claude artifact and give me the link\.\n$/);
  await expect(message).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath(`share-${size}.png`), animations: 'disabled' });
  await page.getByRole('button', { name: /^Worker access/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Full access' })).toContainText('Claude’s own tools');
  await page.screenshot({ path: testInfo.outputPath(`access-${size}.png`), animations: 'disabled' });
});

test('sharing says what it needs under narrower access, and other agents do not offer it', { tag: '@ui' }, async ({ page, request }) => {
  await open(page, request, { ...chat, access: 'home' });
  const share = page.getByRole('button', { name: /^Share as a Claude artifact/ });
  await expect(share).toHaveAttribute('aria-disabled', 'true');
  await expect(share).toHaveAccessibleName(/needs Full access/);
  await open(page, request, { ...chat, provider: 'codex', execution: { provider: 'codex' } });
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(share).toHaveCount(0);
});
