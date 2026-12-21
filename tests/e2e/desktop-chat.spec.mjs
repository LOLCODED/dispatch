import { test, expect } from './fixtures.mjs';

async function desktop(page, request) {
  const original = await (await request.get('/api/workspace')).json();
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], board: {}, sessions: [], activity: [], workflows: [] };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route(/\/api\/director\/messages\/\d+$/, route => {
    const id = route.request().url().split('/').at(-1);
    return route.fulfill({ json: state.messages.find(message => message.id === id) });
  });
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
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Work', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Search tasks')).toHaveCount(0);
  await page.getByRole('link', { name: 'View all work' }).click();
  await page.getByLabel('Search tasks').fill('Review');
  await page.getByRole('button', { name: 'Review 2 on this page' }).click();
  await expect(page.getByText('Review CI — Task changed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review Review CI' })).toBeEnabled();
  expect(sent.sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: '0', review: true }, { id: '1', review: true }]);
});

test('Home keeps the active reply, supports dictating a draft and opens workspace workflows', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.projects = [{ id: 'aa', name: 'Dashboard' }, { id: 'bb', name: 'Service' }];
  state.messages = [{ id: 'aaa', question: 'Earlier question', answer: 'Earlier answer', provider: 'codex' }];
  state.runs = [{ id: 'aaa', mode: 'live', status: 'ready', title: 'Earlier question', kind: 'answer', projectId: 'aa',
    project: { name: 'Dashboard' }, excerpt: 'Review verdict', createdAt: new Date().toISOString() }];
  await page.addInitScript(() => {
    let finish;
    window.webkit = { messageHandlers: { dictation: { postMessage: async ({ action }) => {
      if (action === 'start') return new Promise(resolve => { finish = resolve; });
      finish('check this');
    } } } };
  });
  await page.goto('/');
  await expect(page.getByText('Recent conversation')).toHaveCount(0);
  await expect(page.getByText('Earlier answer')).toHaveCount(0);
  await page.getByRole('link', { name: 'View all work' }).click();
  await expect(page.getByText('Review verdict')).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  const draft = page.getByLabel('Request', { exact: true });
  await draft.fill('Please');
  await page.getByRole('button', { name: 'Dictate on this Mac' }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await expect(draft).toHaveValue('Please check this');
  await page.getByRole('link', { name: 'Workflows' }).click();
  await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
  await expect(page.getByLabel('Project', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check all now' })).toBeDisabled();
});

test('Sessions restores split order, keeps terminal shortcuts out of the PTY and searches providers', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.sessions = ['claude', 'codex', 'grok'].map((profile, i) => ({
    id: String(i), name: 'Example', profile, access: 'standard', status: 'running', activity: 'Quiet',
  }));
  const inputs = [];
  await page.route(/\/api\/terminals\/\d+$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' });
    const data = route.request().postDataJSON();
    if (data.input) inputs.push(data.input);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  const sessions = page.getByRole('link', { name: 'Sessions', exact: true });
  await sessions.click();
  await expect(page.getByRole('application', { name: 'grok terminal' })).toBeVisible();
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  const panes = page.getByRole('application');
  await expect(panes).toHaveCount(2);
  await page.getByRole('button', { name: 'Swap panes' }).click();
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await sessions.click();
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await panes.first().press('Control+]');
  await expect(panes.first()).toHaveAccessibleName('codex terminal');
  await page.getByRole('button', { name: 'Single pane' }).click();
  await page.getByLabel('Search sessions').fill('claude');
  await page.getByLabel('Search sessions').press('Enter');
  await expect(panes).toHaveCount(1);
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  expect(inputs).toEqual([]);
});

test('A named workspace can observe review notifications without choosing a repository or activating work', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), writes = [];
  state.projects = [{ id: 'aa', name: 'Dashboard' }, { id: 'bb', name: 'Service' }];
  state.webhooks = { reviews: true, tickets: false };
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    if (key === 'desktop.workspaces') state.preferences.values[key] = value;
    if (key === 'director.workflows') {
      state.workflows = value;
      writes.push(value);
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByLabel('Workspace name').fill('Product');
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByRole('button', { name: 'Edit workspace' })).toBeVisible();
  await page.getByRole('link', { name: 'Workflows' }).click();
  const picker = name => page.getByRole('combobox', { name, exact: true });
  const option = name => page.getByRole('option', { name, exact: true });
  await expect(picker('Workspace')).toContainText('Product');
  await picker('Pull request reviews trigger').click();
  await option('Webhook + schedule').click();
  await picker('Pull request reviews').click();
  await option('Active').click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toEqual([]);
  await picker('Pull request reviews').click();
  await option('Observe').click();
  await expect.poll(() => writes.length).toBe(1);
  const [workspace] = state.preferences.values['desktop.workspaces'];
  expect(workspace.projectIds).toEqual(['aa', 'bb']);
  expect(writes[0]).toEqual([{ source: 'reviews', workspaceId: workspace.id, mode: 'observe', trigger: 'hybrid' }]);
  await expect(page.getByText(/Every 30 minutes/)).toBeVisible();
  const scans = [];
  await page.route('/api/director/scan', route => {
    scans.push(route.request().postDataJSON());
    return route.fulfill({ json: [] });
  });
  await expect(page.getByRole('button', { name: 'Check all now' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check Pull request reviews now' }).click();
  await expect.poll(() => scans).toEqual(writes[0]);
});

test('Home adapts to current evidence and search exposes quiet work', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.projects = [{ id: 'a', name: 'Checkout' }];
  state.runs = Array.from({ length: 11 }, (_, i) => ({
    id: String(i), kind: 'answer', status: 'ready', project: { name: i ? 'Accounts' : 'Checkout' },
    title: 'Review PR ' + (i + 1), reviewOutcome: 'clear', excerpt: 'No actionable findings.',
  }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'What’s next?' })).toBeVisible();
  const draft = page.getByLabel('Request', { exact: true });
  await draft.fill('Check what needs my attention');
  Object.assign(state.runs[0], { reviewOutcome: 'findings', excerpt: 'A retry can charge twice.' });
  state.runs[1].reviewOutcome = 'incomplete';
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByText('Two items need you.')).toBeVisible();
  await expect(page.getByText(/1 incomplete · 9 reported no findings/)).toBeVisible();
  await expect(page.locator('.home-decisions a')).toHaveCount(2);
  await expect(page.getByText('Review PR 11')).toHaveCount(0);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.keyboard.press('Meta+k');
  await page.getByLabel('Find work or commands').fill('Review PR 11');
  await expect(page.getByRole('link', { name: /Review PR 11/ })).toHaveAttribute('href', '/runs/10');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'View all work' }).click();
  await page.goBack();
  await expect(draft).toHaveValue('Check what needs my attention');
  state.board = { items: { 0: { done: { runId: '0' } }, 1: { done: { runId: '1' } } } };
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByText('What’s next?')).toBeVisible();
});
