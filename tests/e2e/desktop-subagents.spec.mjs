import { test, expect } from './fixtures.mjs';

test('Chat shows only reported subagents and keeps the disclosure open as their status changes', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const original = await (await request.get('/api/workspace')).json();
  const run = {
    id: 'aaa', title: 'Check the release', input: 'Check browser support and the upgrade path before release.',
    createdAt: new Date().toISOString(), mode: 'live', kind: 'change', status: 'implementing', provider: 'codex',
    sessionId: 'release', project: { name: 'Workspace' }, director: true, events: [], interactions: [], checks: [], artifacts: [],
  };
  const state = { ...original, desktop: true, subagents: true, runs: [run], tasks: [], board: {}, sessions: [], workflows: [] };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/runs/aaa/history', route => route.fulfill({ json: [] }));
  // Keep the real EventSource. Each reconnect supplies the latest fixture snapshot.
  await page.route('/api/runs/aaa/events', route => route.fulfill({
    contentType: 'text/event-stream', body: 'retry: 250\ndata: ' + JSON.stringify(run) + '\n\n',
  }));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/chat/aaa');
  const chat = page.getByLabel('Task conversation');
  const disclosure = chat.locator('.chat-agents > summary');
  await expect(chat).toContainText(run.input);
  await expect(disclosure).toHaveCount(0);

  run.subagents = [
    { id: 'a', title: 'Check browser support', status: 'running', tool: 'Search', toolCount: 3 },
    { id: 'b', title: 'Verify the upgrade path', status: 'waiting', toolCount: 0 },
    { id: 'c', parentId: 'b', title: 'Review migration scripts', status: 'completed', tool: 'Read', toolCount: 1 },
  ];
  await expect(disclosure).toContainText('3 subagents');
  await expect(disclosure).toContainText('1 running');
  await expect(disclosure).toContainText('1 waiting');
  const agents = chat.getByRole('list', { name: 'Subagent activity' });
  await expect(agents).toBeHidden();
  await disclosure.press('Enter');
  await expect(agents.getByRole('listitem')).toHaveCount(3);
  await expect(agents).toContainText('3 tool calls');
  await expect(agents).toContainText('Search');
  await expect(agents).not.toContainText('0 tool calls');
  await expect(agents.getByText('Review migration scripts')).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('subagents-light.png') });

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 820 });
  run.subagents[0] = { ...run.subagents[0], status: 'failed', tool: 'Run browser checks', toolCount: 4 };
  run.subagents[1].status = 'unknown';
  run.status = 'ready';
  run.summary = 'Browser support still needs verification.';
  await expect(disclosure).toContainText('1 unconfirmed');
  await expect(disclosure).not.toContainText('running');
  await expect(agents.getByText('Failed', { exact: true })).toBeVisible();
  await expect(agents.getByText('Run browser checks')).toBeVisible();
  await expect(agents.getByText('Unconfirmed', { exact: true })).toBeVisible();
  await expect.poll(() => chat.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('subagents-narrow-dark.png') });
  await disclosure.click();
  await expect(agents).toBeHidden();
  await page.reload();
  await expect(disclosure).toContainText('1 failed');
  await expect(agents).toBeHidden();
});
