import { test, expect } from './fixtures.mjs';

async function conversation(page, request, count) {
  const original = await (await request.get('/api/workspace')).json();
  const run = { id: 'a11', input: 'Compare the changes', title: 'Compare the changes',
    summary: Array.from({ length: 60 }, (_, n) => 'Check ' + n + ' passed.').join('\n\n'),
    mode: 'live', kind: 'answer', status: 'ready', sessionId: 'conversation', createdAt: new Date().toISOString(),
    project: { name: 'Workspace' }, events: [], interactions: [], checks: [], artifacts: [] };
  const next = { ...run, id: 'a12', previousRunId: run.id, input: 'Verify both folders', summary: 'All checks passed.' };
  const state = { ...original, desktop: true, chatActions: false, runs: [run], tasks: [], messages: [],
    board: {}, sessions: [], activity: [], workflows: [] };
  const directories = ['Client', 'Service', 'Tools', 'Archive'].slice(0, count)
    .map((name, index) => ({ name, id: 'd' + index, kind: 'Worktree', path: '/workspace/' + name + '/main' }));
  const launches = [], input = [];
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  for (const item of [run, next]) {
    await page.route('/api/runs/' + item.id + '/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(item) + '\n\n' }));
    await page.route('/api/runs/' + item.id + '/history', route => route.fulfill({ json: item === run ? [] : [run] }));
  }
  await page.route('/api/runs/a11/followup', route => {
    state.runs = [next, { ...run, supersededBy: next.id }];
    return route.fulfill({ json: next });
  });
  await page.route(/\/api\/runs\/a1[12]\/shells$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { directories, sessions: state.sessions } });
    const data = route.request().postDataJSON();
    launches.push(data);
    const directory = directories.find(d => d.id === data.directoryId);
    if (directory.fail) return route.fulfill({ status: 409, json: { error: 'Directory removed. Refresh and try again.' } });
    const session = { id: String(launches.length), chatShell: true, directoryId: directory.id, name: directory.name,
      profile: 'shell', status: 'running', runId: run.id, access: 'standard' };
    state.sessions.push(session);
    return route.fulfill({ json: session });
  });
  await page.route(/\/api\/terminals\/stream\?ids=/, route => route.fulfill({ contentType: 'text/event-stream',
    body: state.sessions.map(s => 'data: ' + JSON.stringify({ id: s.id, frame: { hidden: true, spans: [[0, 0, s.name + ' %']] } }) + '\n\n').join('') }));
  await page.route(/\/api\/terminals\/\d+$/, route => {
    const data = route.request().postDataJSON(), id = route.request().url().split('/').at(-1);
    if (data.close) state.sessions = state.sessions.filter(s => s.id !== id);
    if (data.input) input.push({ id, text: data.input });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/chat/a11');
  const terminal = page.getByRole('button', { name: 'Terminal', exact: true });
  const screens = page.getByRole('application', { name: 'shell terminal' });
  const draft = page.getByPlaceholder('Reply to dispatch…');
  return { state, terminal, screens, draft, launches, input, directories };
}

test('a terminal column is as wide as the letters drawn in it', { tag: '@ui' }, async ({ page, request }) => {
  const { terminal, screens } = await conversation(page, request, 1);
  await terminal.click();
  await expect(screens).toContainText('Client %');
  const { column, letter } = await screens.evaluate(screen => {
    const text = screen.querySelector('span');
    return { column: screen.querySelector('i').getBoundingClientRect().width, letter: text.getBoundingClientRect().width / text.textContent.length };
  });
  expect(Math.abs(column - letter)).toBeLessThan(0.1);
});

test('Chat opens one independent shell, hides it, reconnects and follows a turn without replay', { tag: '@ui' }, async ({ page, request }) => {
  const { state, terminal, screens, draft, launches } = await conversation(page, request, 1);
  await draft.fill('Verify both folders');
  const history = page.getByLabel('Task conversation');
  await history.evaluate(el => { el.scrollTop = 180; });
  await expect(page.getByRole('button', { name: 'Latest' })).toBeVisible();
  await terminal.click();
  await expect(screens).toContainText('Client %');
  await expect(screens).toBeFocused();
  await expect(draft).toHaveValue('Verify both folders');
  await expect(history).toHaveJSProperty('scrollTop', 180);
  await expect(page.getByRole('link', { name: 'Pop out' })).toHaveAttribute('href', '/sessions?id=1&panel=terminal');
  await page.getByRole('button', { name: /Hide Terminal/ }).click();
  await expect(screens).toHaveCount(0);
  expect(state.sessions).toHaveLength(1);
  await terminal.click();
  await expect(screens).toHaveCount(1);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/a12$/);
  await expect(screens).toContainText('Client %');
  expect(launches).toEqual([{ directoryId: 'd0', additional: false }]);
  await page.getByRole('button', { name: 'Add shell' }).click();
  await expect(screens).toHaveCount(2);
  expect(launches[1].additional).toBe(true);
  await page.getByRole('button', { name: /End session ·/ }).last().click();
  await page.getByRole('button', { name: 'Keep running' }).click();
  await expect(screens).toHaveCount(2);
  await page.getByRole('button', { name: /End session ·/ }).last().click();
  await page.getByRole('button', { name: 'End session', exact: true }).click();
  await expect(screens).toHaveCount(1);
  await page.getByRole('button', { name: /End session ·/ }).click();
  await page.getByRole('button', { name: 'End session', exact: true }).click();
  await expect(screens).toHaveCount(0);
  await expect(draft).toBeVisible();
  expect(state.sessions).toHaveLength(0);
});

test('Chat splits selected worktrees, resizes and swaps shells, moves Terminal and restores the group', { tag: '@ui' }, async ({ page, request }, info) => {
  const { terminal, screens, draft, launches, input } = await conversation(page, request, 4);
  await draft.fill('Keep this draft');
  await terminal.click();
  const picker = page.getByRole('dialog', { name: 'Open shells' });
  await picker.getByText('Clear all').click();
  await picker.getByText('Select all').click();
  await picker.getByRole('checkbox', { name: /Archive/ }).uncheck();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('directories.png') });
  await picker.getByText('Open 3 shells').click();
  await expect(screens).toHaveCount(3);
  await screens.last().click();
  await screens.first().hover();
  await expect(screens.first()).toBeFocused();
  await page.keyboard.press('Alt+2');
  await expect(screens.nth(1)).toBeFocused();
  await page.keyboard.press('Control+]');
  await expect(screens.last()).toBeFocused();
  await page.keyboard.press('x');
  await expect.poll(() => input).toEqual([{ id: '3', text: 'x' }]);
  const divider = page.getByRole('separator', { name: 'Pane size' }).first();
  await divider.press('ArrowDown');
  await expect(divider).toHaveAttribute('aria-valuenow', '55');
  const grips = page.locator('.pane-grip');
  await grips.first().dragTo(screens.nth(1));
  await expect(screens.first()).toContainText('Service %');
  await page.locator('.tile-terminal > .tile-bar').dragTo(page.locator('.tile-chat > .tile-bar'));
  await expect(page.locator('.tile-terminal')).toHaveClass(/is-primary/);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('shells-light.png') });
  await terminal.click();
  await expect(screens).toHaveCount(0);
  await terminal.click();
  await expect(screens.first()).toContainText('Service %');
  await expect(divider).toHaveAttribute('aria-valuenow', '55');
  await page.reload();
  await expect(screens).toHaveCount(3);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ animations: 'disabled', path: info.outputPath('shells-dark.png') });
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(page.getByRole('separator', { name: 'Pane size' }).last()).toHaveAttribute('aria-orientation', 'horizontal');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('shells-narrow.png') });
  await terminal.click();
  await expect(draft).toHaveValue('Keep this draft');
  await expect(draft).toBeInViewport();
  expect(launches).toHaveLength(3);
});

test('Missing folders and a partial launch keep the surviving shell and the draft', { tag: '@ui' }, async ({ page, request }) => {
  const { directories, terminal, screens, draft, launches } = await conversation(page, request, 2);
  await draft.fill('Keep this draft');
  directories.forEach(d => d.error = 'Missing directory.');
  await terminal.click();
  await expect(page.getByRole('alert')).toContainText('Missing directory');
  directories.forEach(d => delete d.error);
  directories[1].fail = true;
  await terminal.click();
  await page.getByText('Open 2 shells').click();
  // The finite SSE fixture can also show a reconnect alert in the other pane.
  await expect(page.getByRole('alert').filter({ hasText: 'Service · Directory removed' })).toBeVisible();
  await expect(screens).toHaveCount(1);
  await expect(draft).toHaveValue('Keep this draft');
  expect(launches).toHaveLength(2);
  directories[1].fail = false;
  await page.getByRole('button', { name: 'Add shell' }).click();
  await expect(page.getByRole('checkbox', { name: /Client/ })).not.toBeChecked();
  await page.getByText('Open shell', { exact: true }).click();
  await expect(screens).toHaveCount(2);
  expect(launches).toHaveLength(3);
});
