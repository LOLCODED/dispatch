import { test, expect } from './fixtures.mjs';

const profiles = { shell: { state: 'ready' }, claude: { state: 'ready' }, codex: { state: 'ready' } };
const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const session = (number, cli, name, where, days, extra) => ({ id: id(number), cli, name, where, path: `~/code/${where}`, gone: false, at: new Date(Date.now() - days * 86400000 - 60000).toISOString(), ...extra });
const talk = { asked: 2, hidden: 0, messages: [
  { you: true, text: 'The total is wrong when a discount code is used twice.' },
  { you: false, text: 'Fixed. The discount was applied **once per item** instead of once per order.\n\n- `cart/total.js` now applies it at the end\n- Two tests cover a repeated code' },
  { you: true, text: 'Can you also show the discount on its own line?' },
] };
const longTalk = { asked: 60, hidden: 20, messages: Array.from({ length: 60 }, (_, index) => ({ you: index % 2 === 0, text: `Message ${index + 1}` })) };
const earlier = [
  session(1, 'claude', 'Fix the checkout total', 'shop', 0, { projectId: 'shop' }),
  session(2, 'codex', 'Add a dark theme to the settings page', 'notes-app', 1),
  session(3, 'claude', 'Plan the summer trip budget', 'Home folder', 3, { path: '~' }),
  session(4, 'codex', 'Move the old importer to the new API', 'old-importer', 6, { gone: true }),
  ...Array.from({ length: 40 }, (_, index) => session(index + 5, index % 3 ? 'codex' : 'claude', `Small change ${index + 1}`, 'notes-app', 8 + index)),
];

async function cli(page, request, { sessions = [], found = earlier, open = [] } = {}) {
  const original = await (await request.get('/api/workspace')).json(), continued = [];
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], board: {}, activity: [], workflows: [], projects: [{ id: 'shop', name: 'shop' }], sessions };
  if (open.length) state.preferences.values['desktop.sessions'] = { all: { groups: open.map(tab => ({ tree: tab, focus: tab })), current: open[0] } };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/terminals/profiles', route => route.fulfill({ json: profiles }));
  await page.route(/\/api\/terminals\/[a-z]+$/, route => route.request().method() === 'GET' && !route.request().url().endsWith('profiles') ? route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' }) : route.fallback());
  await page.route(/\/api\/terminals\/[a-z]$/, route => {
    if (!route.request().postDataJSON()?.close) return route.fallback();
    state.sessions = state.sessions.filter(session => !route.request().url().endsWith(session.id));
    return route.fulfill({ json: {} });
  });
  await page.route('/api/cli-sessions', route => route.fulfill({ json: found }));
  await page.route(/\/api\/cli-sessions\/.+$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: route.request().url().endsWith(id(5)) ? longTalk : talk });
    continued.push(route.request().url().split('/').at(-1));
    if (state.reopened) { const opened = state.reopened(continued.at(-1)); state.sessions = [...state.sessions, opened]; return route.fulfill({ status: 201, json: opened }); }
    if (continued.length === 1 && found.failing) return route.fulfill({ status: 409, json: { error: 'Claude Code is not signed in.' } });
    const opened = { id: 'resumed', profile: 'claude', name: 'shop', status: 'running', activity: 'Running' };
    if (!state.sessions.some(item => item.id === 'resumed')) state.sessions = [...state.sessions, opened];
    return route.fulfill({ status: 201, json: opened });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  return { state, continued, rows: page.locator('.cli-session'), strip: page.locator('.desk-sessions .session-strip') };
}
const running = { id: 'a', profile: 'shell', name: 'Server', status: 'running', activity: 'Running' };
const picture = (page, name) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test('With no tabs open, earlier sessions sit under the terminal tiles and one press continues them', { tag: '@ui' }, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { continued, rows } = await cli(page, request);
  await expect(page.getByText('Open a terminal')).toBeVisible();
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toContainText('Fix the checkout total');
  const tiles = await page.locator('.terminal-tile').first().boundingBox(), list = await page.locator('.cli-recent').boundingBox();
  expect(list.y).toBeGreaterThan(tiles.y + tiles.height);
  await picture(page, 'no-tabs');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(rows.first()).toContainText('Small change 5');
  await page.getByRole('button', { name: 'Claude Code', exact: true }).last().click();
  await expect(rows.first()).toContainText('Fix the checkout total');
  await page.getByRole('searchbox', { name: 'Find a session' }).fill('summer trip');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page.locator('.session-tab')).toHaveText(/Plan the summer trip budget/);
  expect(continued).toEqual([id(3)]);
});

test('With nothing earlier, the empty page is only the tiles', { tag: '@ui' }, async ({ page, request }) => {
  await cli(page, request, { found: [] });
  await expect(page.locator('.terminal-tile').first()).toBeVisible();
  await expect(page.getByText('Pick up where you left off')).toHaveCount(0);
  await picture(page, 'nothing-earlier');
  await page.getByRole('button', { name: 'Earlier sessions' }).click();
  await expect(page.getByText('No earlier sessions')).toBeVisible();
});

test('Plus opens a new tab page beside open tabs, and leaving it brings the tab back', { tag: '@ui' }, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { rows, strip } = await cli(page, request, { sessions: [running], open: ['a'] }), terminal = page.getByRole('application');
  await expect(terminal).toBeVisible();
  await strip.getByRole('button', { name: 'New tab' }).click();
  await expect(strip.locator('.new-tab')).toHaveText('New tab');
  await expect(rows).toHaveCount(8); await expect(terminal).toHaveCount(0);
  await picture(page, 'new-tab');
  await strip.getByRole('button', { name: 'Close the new tab' }).click();
  await expect(terminal).toBeVisible();
  await strip.getByRole('button', { name: 'New tab' }).click();
  await page.keyboard.press('Escape');
  await expect(terminal).toBeVisible();
  await strip.getByRole('button', { name: 'New tab' }).click();
  await strip.locator('.session-tab').filter({ hasText: 'Server' }).locator('button').first().click();
  await expect(terminal).toBeVisible(); await expect(strip.locator('.new-tab')).toHaveCount(0);
});

test('The history button is last in the tab row and shows a session before continuing it', { tag: '@ui' }, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { rows, strip, continued } = await cli(page, request, { sessions: [running], open: ['a'] }), button = strip.getByRole('button', { name: 'Earlier sessions' });
  expect((await button.boundingBox()).x).toBeGreaterThan((await strip.getByRole('button', { name: 'Tab layout' }).boundingBox()).x);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(30);
  await expect(page.getByRole('heading', { name: 'Fix the checkout total' })).toBeVisible();
  await expect(page.getByText('once per item')).toBeVisible();
  await picture(page, 'history');
  await rows.filter({ hasText: /Small change 1notes/ }).click();
  await expect(page.getByText('Message 60', { exact: true })).toBeInViewport();
  await rows.filter({ hasText: 'old importer' }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await rows.filter({ hasText: 'dark theme' }).click();
  await expect(page.getByText('~/code/notes-app · 2 messages · 1d ago')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.session-tab')).toHaveCount(2);
  await expect(strip.locator('.session-tab[data-active=true]')).toContainText('Add a dark theme');
  expect(continued).toEqual([id(2)]);
});

test('A session whose folder is gone opens to read, and a failed start says why', { tag: '@ui' }, async ({ page, request }) => {
  const { rows, continued } = await cli(page, request, { found: Object.assign([...earlier], { failing: true }) });
  await rows.first().click();
  await expect(page.getByRole('alert')).toHaveText(/not signed in/);
  await expect(rows.first()).toBeEnabled();
  await rows.filter({ hasText: 'old importer' }).click();
  await expect(page.getByRole('heading', { name: 'Move the old importer to the new API' })).toBeVisible();
  expect(continued).toHaveLength(1);
});

test('On a phone the list and the conversation take turns', { tag: '@ui' }, async ({ page, request }) => {
  const { rows } = await cli(page, request);
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(rows).toHaveCount(8); await picture(page, 'phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Earlier sessions' }).click();
  await expect(page.getByRole('heading', { name: 'Fix the checkout total' })).toBeHidden();
  await rows.first().click();
  await expect(page.getByText('once per item')).toBeVisible(); await expect(rows.first()).toBeHidden();
  await picture(page, 'phone-reading');
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(rows.first()).toBeVisible();
});

test('A new panel can continue an earlier session beside the open one', { tag: '@ui' }, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { rows, continued } = await cli(page, request, { sessions: [running], open: ['a'] }), dialog = page.getByRole('dialog', { name: 'New panel' });
  await page.getByRole('button', { name: 'New panel' }).click();
  await expect(rows).toHaveCount(8); await expect(dialog.getByRole('radio', { name: 'Codex' })).toBeVisible();
  await picture(page, 'new-panel');
  await dialog.getByRole('searchbox', { name: 'Find a session' }).fill('dark theme');
  await rows.first().click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('application')).toHaveCount(2); await expect(page.locator('.session-tab')).toHaveCount(1);
  expect(continued).toEqual([id(2)]);
});

test('A middle click closes a tab, and a running session asks first', { tag: '@ui' }, async ({ page, request }) => {
  const ended = { id: 'b', profile: 'shell', name: 'Done', status: 'exited', activity: 'Completed' };
  const { strip } = await cli(page, request, { sessions: [running, ended], open: ['a', 'b'] }), tab = name => strip.locator('.session-tab').filter({ hasText: name }), middle = { button: 'middle' };
  await expect(tab('Server')).toBeVisible();
  await tab('Server').click(middle);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep running' }).click();
  await expect(tab('Server')).toBeVisible();
  await tab('Done').click(middle);
  await expect(page.getByRole('alertdialog')).toHaveCount(0); await expect(tab('Done')).toHaveCount(0);
  await strip.getByRole('button', { name: 'New tab' }).click();
  await strip.locator('.new-tab').click(middle);
  await expect(strip.locator('.new-tab')).toHaveCount(0);
});

test('The wheel goes to the terminal as whole lines with the place of the pointer', { tag: '@ui' }, async ({ page, request }) => {
  await cli(page, request, { sessions: [running], open: ['a'] });
  const sent = [], screen = page.getByRole('application');
  await page.route('/api/terminals/a', route => { if (route.request().method() === 'GET') return route.fallback(); sent.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await screen.hover({ position: { x: 100, y: 66 } });
  for (const pixels of [-10, -10, -95]) await page.mouse.wheel(0, pixels);
  const wheel = () => sent.filter(data => 'wheel' in data);
  await expect.poll(() => wheel().reduce((sum, data) => sum + data.wheel, 0)).toBe(-6);
  for (const { row, col } of wheel()) { expect(row).toBe(3); expect(col).toBeGreaterThan(5); }
});

test('After a restart tabs continue their conversation by themselves, and what cannot come back is gone', { tag: '@ui' }, async ({ page, request }) => {
  const terminal = (letter, profile, name, sessionId) => ({ id: letter, profile, name, sessionId, status: 'running', activity: 'Running' });
  const { state, continued, strip } = await cli(page, request, { sessions: [terminal('a', 'claude', 'Shop', id(1)), terminal('b', 'codex', 'Notes', id(2)), terminal('c', 'shell', 'Server'), terminal('d', 'claude', 'Never used', id(99))], open: ['a', 'b', 'c', 'd'] });
  const saved = () => state.preferences.values['desktop.sessions'].all;
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; return route.fulfill({ json: {} }); });
  await page.route(/\/api\/terminals\/stream/, route => route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' }));
  await page.route('/sessions', async route => route.fulfill({ response: await request.get('/') }));
  await strip.locator('.session-tab').filter({ hasText: 'Notes' }).locator('button').first().click();
  await strip.locator('.session-tab').filter({ hasText: 'Shop' }).locator('button').first().click();
  await expect.poll(() => saved().terminals?.map(({ sessionId }) => sessionId)).toEqual([id(1), id(2), undefined, id(99)]);
  state.reopened = session => ({ ...terminal(session === id(1) ? 'e' : 'f', 'claude', session === id(1) ? 'Shop' : 'Notes', session) });
  state.sessions = [];
  await page.goto('/sessions');
  await expect(strip.locator('.session-tab')).toHaveCount(2);
  await expect(page.getByRole('application')).toBeVisible();
  expect(continued).toEqual([id(1)]);
  await strip.locator('.session-tab').filter({ hasText: 'Notes' }).locator('button').first().click();
  await expect(page.getByRole('application')).toBeVisible();
  await expect.poll(() => continued).toEqual([id(1), id(2)]);
  await expect(strip.locator('.session-tab')).toHaveCount(2);
  await expect.poll(() => saved().groups.map(({ tree }) => tree)).toEqual(['e', 'f']);
  const note = page.getByRole('status').filter({ hasText: '2 tabs did not come back' });
  await expect(note).toContainText('Never used (Claude Code): no saved conversation was found.');
  await expect(note).toContainText('Server (Shell): a shell cannot continue after a restart.');
  await picture(page, 'did-not-come-back');
  await note.getByRole('button', { name: 'Dismiss' }).click();
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(strip.locator('.session-tab')).toHaveCount(2); await expect(note).toHaveCount(0);
});

test('A session that ended by itself does not come back after a restart', { tag: '@ui' }, async ({ page, request }) => {
  const talk = { id: 'a', profile: 'claude', name: 'Shop', sessionId: id(1), status: 'running', activity: 'Running' }, other = { ...running, id: 'b' };
  const { state, continued } = await cli(page, request, { sessions: [talk, other], open: ['a', 'b'] }), terminals = () => state.preferences.values['desktop.sessions'].all.terminals;
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; return route.fulfill({ json: {} }); });
  await page.route('/sessions', async route => route.fulfill({ response: await request.get('/') }));
  await page.locator('.session-tab').filter({ hasText: 'Shop' }).locator('button').first().click();
  await expect.poll(() => terminals()?.[0].sessionId).toBe(id(1));
  state.sessions = [{ ...talk, status: 'exited', activity: 'Completed' }, other];
  await expect.poll(() => terminals()[0].sessionId).toBe(undefined);
  state.sessions = [];
  await page.goto('/sessions');
  await expect(page.getByText('Open a terminal')).toBeVisible();
  await expect(page.locator('.session-tab')).toHaveCount(0); expect(continued).toEqual([]);
  await expect(page.getByText('1 tab did not come back')).toBeVisible(); await expect(page.getByText('Shop (Claude Code)')).toHaveCount(0);
});

test('Nothing is reported for a tab someone closed, also when another workspace still lists it', { tag: '@ui' }, async ({ page, request }) => {
  const { state } = await cli(page, request, { sessions: [running, { ...running, id: 'b', name: 'Other' }], open: ['a', 'b'] }), layouts = () => state.preferences.values['desktop.sessions'];
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; return route.fulfill({ json: {} }); });
  await page.route('/sessions', async route => route.fulfill({ response: await request.get('/') }));
  await page.locator('.session-tab').filter({ hasText: 'Other' }).locator('button').first().click();
  await expect.poll(() => layouts().all.terminals?.length).toBe(2);
  layouts().shop = structuredClone(layouts().all);
  await page.reload();
  await page.locator('.session-tab').filter({ hasText: 'Server' }).click({ button: 'middle' });
  await page.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
  await expect(page.locator('.session-tab')).toHaveCount(1);
  await expect.poll(() => layouts().shop.terminals.map(({ id }) => id)).toEqual(['b']);
  await expect(page.getByText('did not come back')).toHaveCount(0);
});

test('While sessions load, their places are already there', { tag: '@ui' }, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { rows } = await cli(page, request, { found: [] }), hold = Promise.withResolvers();
  await page.route('/api/cli-sessions', async route => { await hold.promise; return route.fulfill({ json: earlier }); });
  await page.route('/api/terminals/profiles', async route => { await hold.promise; return route.fulfill({ json: profiles }); });
  await page.goto('/'); await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await expect(page.locator('.cli-session[data-loading]')).toHaveCount(8);
  const top = async () => Math.round((await page.locator('.cli-rows').boundingBox()).y), before = await top();
  await picture(page, 'loading');
  await page.getByRole('button', { name: 'Earlier sessions' }).click();
  await picture(page, 'loading-history');
  await page.getByRole('button', { name: 'New tab' }).click();
  hold.resolve();
  await expect(page.locator('.cli-session[data-loading]')).toHaveCount(0);
  await expect(rows).toHaveCount(8);
  expect(Math.abs(await top() - before)).toBeLessThan(12);
});
