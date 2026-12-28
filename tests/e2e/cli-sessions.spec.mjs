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
  const tiles = await page.locator('.start-tile').first().boundingBox(), list = await page.locator('.cli-recent').boundingBox();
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
  await expect(page.locator('.start-tile').first()).toBeVisible();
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

// A terminal that shows the frame it is given, and keeps what is sent to it.
async function terminal(page, request, frame, { profile = 'shell' } = {}) {
  await cli(page, request, { sessions: [{ ...running, profile }], open: ['a'] });
  const sent = [], after = [], spans = [[0, 0, 'on ', '#a1db89', null, true, false, false, false, false], [0, 3, 'main', null, null, false, false, false, false, false], [2, 2, 'Jump to bottom', null, null, false, false, false, true, false]];
  const shown = { spans, cursor: [3, 0], hidden: false, scroll: 0, rows: 20, cols: 80, mouse: 'none', copy: null, ...frame };
  await page.route(/\/api\/terminals\/(?:a|stream\?ids=a)$/, route => {
    if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); }
    const data = value => `data: ${JSON.stringify(route.request().url().includes('stream') ? { id: 'a', frame: value } : value)}\n\n`;
    return route.fulfill({ contentType: 'text/event-stream', body: `retry: 300\n${[shown, ...after.splice(0).map(more => ({ ...shown, ...more }))].map(data).join('')}` });
  });
  await page.goto('/'); await page.getByRole('link', { name: 'CLI', exact: true }).click();
  const screen = page.getByRole('application'); await expect(screen).toContainText('Jump to bottom');
  return { screen, sent, after };
}

test('Keys do in a terminal what they do in any other', { tag: '@ui' }, async ({ page, request }) => {
  const { screen, sent } = await terminal(page, request, {}, { profile: 'claude' }); await screen.focus();
  for (const key of ['Control+Backspace', 'Control+ArrowLeft', 'Shift+Tab', 'Shift+Enter', 'Alt+b', 'Shift+PageUp']) await page.keyboard.press(key);
  await expect.poll(() => sent.filter(data => 'input' in data || 'scroll' in data)).toEqual([{ input: '\x17' }, { input: '\x1b[1;5D' }, { input: '\x1b[Z' }, { input: '\x1b\r' }, { input: '\x1bb' }, { scroll: 19 }]);
  await expect(screen).toBeFocused();
});

test('A click and a drag reach a program that follows the mouse, and Shift selects text instead', { tag: '@ui' }, async ({ page, request }) => {
  const { screen, sent } = await terminal(page, request, { mouse: 'drag', alternate: true }), clicks = () => sent.filter(data => 'mouse' in data);
  const at = await screen.getByText('Jump to bottom').boundingBox(), y = at.y + at.height / 2;
  await page.mouse.click(at.x + 4, y);
  await expect.poll(clicks).toEqual([{ mouse: 'down', button: 0, row: 2, col: 2, shift: false, alt: false, ctrl: false }, { mouse: 'up', button: 0, row: 2, col: 2, shift: false, alt: false, ctrl: false }]);
  await expect(screen).toBeFocused();
  await page.mouse.move(at.x + 4, y); await page.mouse.down(); await page.mouse.move(at.x + at.width - 4, y, { steps: 6 }); await page.mouse.up();
  await expect.poll(() => clicks().slice(2).map(({ mouse }) => mouse)).toEqual(expect.arrayContaining(['down', 'move', 'up'])); expect(clicks().at(-1)).toMatchObject({ mouse: 'up', col: 15 });
  const count = clicks().length; await page.keyboard.down('Shift'); await page.mouse.move(at.x + 1, y); await page.mouse.down(); await page.mouse.move(at.x + at.width - 1, y, { steps: 4 }); await page.mouse.up(); await page.keyboard.up('Shift');
  expect(clicks().length).toBe(count); expect(await page.evaluate(() => getSelection().toString())).toContain('Jump to bott');
});

test('What a program copies reaches the clipboard, also when it draws right after, but not what it copied before', { tag: '@ui' }, async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const word = text => Buffer.from(text).toString('base64'), read = () => page.evaluate(() => navigator.clipboard.readText());
  const { screen, after } = await terminal(page, request, { copy: { id: 1, data: word('old') } });
  await page.evaluate(() => navigator.clipboard.writeText('mine')); await screen.focus();
  after.push({ copy: null }, { copy: { id: 2, data: word('new ✓') } }, { copy: null });
  await expect.poll(read).toBe('new ✓');
});

test('Copied text keeps the lines of the screen', { tag: '@ui' }, async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { screen } = await terminal(page, request), first = await screen.getByText('on', { exact: true }).boundingBox(), last = await screen.getByText('Jump to bottom').boundingBox();
  await page.mouse.move(first.x + 1, first.y + 9); await page.mouse.down(); await page.mouse.move(last.x + last.width - 1, last.y + 9, { steps: 8 }); await page.mouse.up();
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('on main\n\n  Jump to bottom');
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
