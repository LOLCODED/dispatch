import { test, expect } from './fixtures.mjs';

async function desktop(page, request) {
  const original = await (await request.get('/api/workspace')).json();
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], board: {}, sessions: [], activity: [], workflows: [] };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  return state;
}

test('Home continues a read-only conversation until New topic', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), paths = [];
  await page.route(/\/api\/(director\/messages|runs\/[^/]+\/followup)$/, route => {
    paths.push(new URL(route.request().url()).pathname);
    const input = route.request().postDataJSON().input;
    const run = { id: String(paths.length), mode: 'live', title: input, project: { name: 'Example' },
      status: 'ready', kind: 'answer', resumable: true, createdAt: new Date().toISOString() };
    state.runs.unshift(run);
    state.messages.unshift({ id: run.id, question: input, answer: 'A direct reply ' + run.id, provider: 'codex' });
    return route.fulfill({ json: run });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Request' });
  await input.fill('What changed?');
  await input.press('Shift+Enter');
  await expect(input).toHaveValue('What changed?\n');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 1')).toBeVisible();
  await input.fill('Why?');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 2')).toBeVisible();
  await page.getByRole('button', { name: 'New topic' }).click();
  await input.fill('Tell me about another project');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 3')).toBeVisible();
  expect(paths).toEqual(['/api/director/messages', '/api/runs/1/followup', '/api/director/messages']);
});

test('Review sends only visible questions and keeps a failed submission retryable', { tag: '@tasks' }, async ({ page, request }) => {
  const state = await desktop(page, request), sent = [];
  state.tasks = ['Review release', 'Review CI', 'Other question', 'Review later'].map((title, i) => ({
    id: String(i), title, kind: i === 3 ? 'change' : 'answer', createdAt: new Date().toISOString(),
  }));
  await page.route(/\/api\/tasks\/\d+\/start$/, route => {
    const id = new URL(route.request().url()).pathname.split('/')[3];
    sent.push({ id, review: route.request().postDataJSON().review });
    if (id === '1') return route.fulfill({ status: 409, json: { error: 'Task changed' } });
    state.tasks = state.tasks.filter(task => task.id !== id);
    return route.fulfill({ json: { id } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Work', exact: true }).click();
  await page.getByLabel('Search tasks').fill('Review');
  await page.getByRole('button', { name: 'Review 2 on this page' }).click();
  await expect(page.getByText('Review CI — Task changed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review Review CI' })).toBeEnabled();
  expect(sent.sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: '0', review: true }, { id: '1', review: true }]);
});
