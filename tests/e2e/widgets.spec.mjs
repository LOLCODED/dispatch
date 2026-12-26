import { test, expect } from './fixtures.mjs';
import { readyRun } from './ui-helpers.mjs';
import { defaultHome } from '../../src/widget-layout.mjs';
import { widgetPage } from '../../src/widget-page.mjs';
import { frameHeaders } from '../../src/widgets.mjs';

const uuid = '11111111-2222-4333-8444-555555555555', sprintId = `made:${uuid}`;
const chat = (id, title, status, extra) => ({ id, mode: 'live', kind: 'change', title, status, projectId: 'a1', project: { name: 'storefront' }, repositories: [], createdAt: '2026-01-02T00:00:00Z', ...extra });
const chats = () => [
  chat('a01', 'Sync settings', 'blocked', { question: 'Which edit wins?' }), chat('a02', 'Checkout totals', 'blocked', { question: 'Approve the migration?' }),
  chat('a03', 'Weekly export', 'validating'), chat('a04', 'Image loading', 'implementing'), chat('a05', 'Late banner on invoices', 'implementing'),
  chat('a06', 'Due date is a day off', 'ready', { finishedAt: '2026-01-02T01:00:00Z' }), chat('a07', 'Search filters', 'ready', { finishedAt: '2026-01-02T01:00:00Z' }),
];
const sprintHtml = `<ul id="list"></ul><button class="row" id="ask">Plan the next one</button><script>
dispatch.watch('tracker_sprint', rows => { list.replaceChildren(...rows.map(row => { const item = document.createElement('li'), line = document.createElement('div'), dot = document.createElement('i'), name = document.createElement('span'), state = document.createElement('small');
  line.className = 'row'; dot.className = 'dot'; dot.dataset.tone = row.tone; name.textContent = row.title; state.textContent = row.state; line.append(dot, name, state); item.append(line); return item; })); });
ask.onclick = () => dispatch.chat('Plan the next ticket');
fetch('https://example.com').catch(() => { document.body.dataset.network = 'blocked'; });
</script>`;
const sprint = (extra = {}) => ({ id: sprintId, title: 'My sprint', reads: [{ source: 'tracker_sprint', label: 'Tracker: sprint', own: false, timed: true }], runs: [], updatedAt: '2026-01-02T00:00:00Z', allowed: true, ...extra });
const sprintRows = [{ title: 'AB#9999 Late invoices', state: 'Active', tone: 'active' }, { title: 'AB#10004 Refund emails', state: 'New' }];

async function home(page, request, { widgets = [], layout, runs = chats(), extra = {} } = {}) {
  const original = await (await request.get('/api/workspace')).json(), saves = [];
  const state = { ...original, desktop: true, homeProjectId: 'home', projects: [{ id: 'a1', name: 'storefront', repositoryPath: '/code/storefront' }], runs, tasks: [], board: {}, sessions: [], activity: [], widgets, workflows: [{ id: 'w1', source: 'briefing', prompt: 'Morning briefing' }, { id: 'w2', source: 'alerts', paused: true }], ...extra };
  state.preferences = { unset: [], values: { ...original.preferences.values, ...(layout && { 'desktop.home': layout }) } };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; saves.push(value); return route.fulfill({ json: {} }); });
  await page.route(`/api/widgets/${uuid}?*`, route => route.fulfill({ body: widgetPage({ title: 'My sprint', html: sprintHtml }), headers: frameHeaders }));
  await page.route(`/api/widgets/${uuid}/*`, route => {
    const action = route.request().url().split('/').at(-1);
    if (action === 'read') return route.fulfill({ json: { data: sprintRows } });
    state.widgets = state.widgets.map(widget => ({ ...widget, allowed: true }));
    state.preferences.values['desktop.home'] = [...(state.preferences.values['desktop.home'] ?? defaultHome), { id: sprintId, w: 2, h: 1 }];
    return route.fulfill({ status: 201, json: { id: sprintId } });
  });
  return { state, saves };
}

const widget = (page, name) => page.getByRole('region', { name, exact: true });
const order = page => page.locator('.widget').evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
const full = [{ id: 'terminal', w: 2, h: 1 }, { id: 'workflows', w: 2, h: 1 }, { id: sprintId, w: 2, h: 1 }];

async function lift(page, name, target) {
  const from = await widget(page, name).locator('header').boundingBox(), to = await widget(page, target).boundingBox();
  await page.mouse.move(from.x + 60, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 40, { steps: 12 });
}

test('Widgets are lifted, make room for each other and keep their new place', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { state } = await home(page, request, { widgets: [sprint()], layout: full });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByText('Your widgets')).toHaveCount(0);
  await expect(page.frameLocator('iframe[title="My sprint"]').getByText('AB#9999 Late invoices')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('home.png') });
  await lift(page, 'Terminal', 'My sprint');
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('lifted.png') });
  expect(await order(page)).toEqual(['Workflows', 'My sprint', 'Terminal']);
  await page.mouse.up();
  await expect.poll(() => state.preferences.values['desktop.home'].map(item => item.id)).toEqual(['workflows', sprintId, 'terminal']);
  await expect.poll(async () => Math.round((await widget(page, 'Terminal').boundingBox()).y - (await widget(page, 'Workflows').boundingBox()).y)).toBe(0);
  await expect(page).toHaveURL('/');
});

test('A widget is moved and resized from the keyboard, resized by its corner and removed after asking', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { state } = await home(page, request, { widgets: [sprint()], layout: [{ id: 'needs', w: 2, h: 1 }, ...full] }), blocked = [];
  page.on('console', message => { if (message.text().includes("a hash ('sha256-47DEQ")) blocked.push(message.text()); });
  const saved = () => state.preferences.values['desktop.home'].map(({ id, w, h }) => id + w + h);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.widget')).toHaveCount(3);
  const box = await page.locator('.desk-compose').boundingBox(), counts = await page.getByRole('navigation', { name: 'Work', exact: true }).boundingBox();
  expect(counts.y).toBeGreaterThan(box.y + box.height); expect((await widget(page, 'Terminal').boundingBox()).y).toBeGreaterThan(counts.y + counts.height);
  await widget(page, 'Terminal').focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(saved).toEqual(['workflows21', 'terminal21', `${sprintId}21`]);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(saved).toEqual(['workflows21', 'terminal32', `${sprintId}21`]);
  await page.waitForTimeout(500);
  await widget(page, 'Workflows').hover();
  const corner = await widget(page, 'Workflows').locator('.widget-resize').boundingBox();
  await page.mouse.move(corner.x + 10, corner.y + 10);
  await page.mouse.down();
  await page.mouse.move(corner.x + 200, corner.y + 10, { steps: 6 });
  await page.mouse.up();
  await expect.poll(saved).toEqual(['workflows31', 'terminal32', `${sprintId}21`]);
  await widget(page, 'My sprint').hover();
  await widget(page, 'My sprint').getByRole('button', { name: 'Remove' }).click();
  await page.screenshot({ path: testInfo.outputPath('remove.png') });
  await page.getByRole('dialog', { name: 'Remove My sprint?' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(widget(page, 'My sprint').getByRole('button', { name: 'Remove' })).toBeFocused();
  await widget(page, 'My sprint').focus();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(widget(page, 'My sprint')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New widget' })).toHaveCount(0);
  expect(blocked).toEqual([]);
});

test('A widget made in a chat previews beside it, says what it can use and is added by the owner', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const run = { ...await readyRun(request, 'Make a widget with my sprint tickets'), linked: [], kind: 'answer', summary: 'Here it is, beside this chat. It reads your sprint and can’t change tickets.' };
  const { state } = await home(page, request, { widgets: [sprint({ runs: [run.id], allowed: false })], runs: [chat(run.id, run.title, 'ready', { kind: 'answer' })] });
  await page.route(`/api/runs/${run.id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(run)}\n\n` }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/chat/${run.id}`);
  const preview = page.getByRole('region', { name: 'My sprint preview' }), frame = page.frameLocator('iframe[title="My sprint"]');
  await expect(preview).toContainText('Reads: Tracker: sprint');
  await expect(preview).toContainText('No internet access, files or logins');
  await expect(frame.getByText('AB#10004 Refund emails')).toBeVisible();
  await expect(frame.locator('body')).toHaveAttribute('data-network', 'blocked');
  await page.screenshot({ path: testInfo.outputPath('preview.png') });
  await frame.getByRole('button', { name: 'Plan the next one' }).click();
  await expect(preview).toContainText('“Plan the next ticket”');
  await preview.getByRole('button', { name: 'Add to Home' }).click();
  await expect(preview).toContainText('On Home');
  await page.goto('/');
  await expect(widget(page, 'My sprint')).toBeVisible();
  await page.frameLocator('iframe[title="My sprint"]').getByRole('button', { name: 'Plan the next one' }).click();
  await expect(page.getByLabel('Request', { exact: true })).toHaveValue('Plan the next ticket');
  await widget(page, 'My sprint').hover();
  await page.screenshot({ path: testInfo.outputPath('tools.png') });
  await widget(page, 'My sprint').getByRole('button', { name: 'Edit in chat' }).click();
  await expect(page).toHaveURL(`/chat/${run.id}`);
  await expect(preview).toBeVisible();
  await page.goto('/');
  state.widgets = [sprint({ allowed: false })];
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(widget(page, 'My sprint').getByRole('button', { name: 'Allow' })).toBeVisible();
});

test('Widgets stack on a phone', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await home(page, request, { widgets: [sprint()], layout: full });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const [first, second] = [await widget(page, 'Terminal').boundingBox(), await widget(page, 'Workflows').boundingBox()];
  expect(second.y).toBeGreaterThan(first.y + first.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('phone.png') });
});

test('The message box suggests things to try, and /widget asks for one directly', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const sent = [];
  await home(page, request, { widgets: [sprint()], layout: full });
  await page.route('/api/director/messages', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 400, json: { error: 'Stopped here.' } }); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const tips = page.locator('.composer-tips'), field = page.getByLabel('Request', { exact: true });
  await expect(tips).toHaveText('What should I handle?');
  await expect(tips).toHaveText('Try/widget my token use this week');
  await page.screenshot({ path: testInfo.outputPath('tips.png') });
  await field.fill('/widget');
  await expect(tips).toHaveCount(0);
  await field.press('Enter');
  await expect(field).toHaveValue('/widget ');
  await field.press('Enter');
  await expect(page.getByText('Describe the widget after /widget.')).toBeVisible();
  await field.fill('/widget my sprint tickets');
  await expect(page.locator('.command-name')).toHaveText('/widget');
  await page.screenshot({ path: testInfo.outputPath('command.png') });
  await field.press('Enter');
  await expect.poll(() => sent.map(({ input, kind }) => [input, kind])).toEqual([['/widget my sprint tickets', 'auto']]);
  await widget(page, 'My sprint').hover();
  await field.fill('');
  await widget(page, 'My sprint').getByRole('button', { name: 'Edit in chat' }).click();
  await expect(field).toHaveValue('/widget Change “My sprint”: ');
});

test('A slash lists the commands Home can act on, by keyboard or click', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const calls = [];
  await home(page, request, { widgets: [sprint()], layout: full });
  await page.route('/api/director/messages', route => { calls.push('chat'); return route.fulfill({ status: 400, json: { error: 'Stopped here.' } }); });
  await page.route('/api/brain/forget', route => { calls.push(route.request().postDataJSON()); return route.fulfill({ json: { matches: [{ id: 'm1', label: 'Use Prisma', scope: 'global', kind: 'note' }] } }); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const field = page.getByLabel('Request', { exact: true }), menu = page.getByRole('listbox', { name: 'Commands' }), chosen = menu.getByRole('option', { selected: true });
  await field.pressSequentially('/');
  await expect(menu.getByRole('option')).toHaveText([/^\/todo.*later/, /^\/widget.*Home/, /^\/workflow.*schedule/, /^\/forget.*remembers/]);
  await page.screenshot({ path: testInfo.outputPath('menu.png'), animations: 'disabled' });
  await field.press('ArrowUp');
  await expect(chosen).toContainText('/forget');
  await field.press('ArrowDown');
  await expect(chosen).toContainText('/todo');
  await field.pressSequentially('wo');
  await expect(menu.getByRole('option')).toHaveCount(1);
  await field.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(field).toHaveValue('/wo');
  await field.fill('/t');
  await field.press('Tab');
  await expect(field).toHaveValue('/todo ');
  await expect(field).toBeFocused();
  await field.press('Enter');
  await expect(page.getByText('Describe the task after /todo.')).toBeVisible();
  await field.fill('/');
  await menu.getByRole('option', { name: '/forget' }).click();
  await expect(menu).toHaveCount(0);
  await expect(field).toBeFocused();
  await field.pressSequentially('prisma');
  await field.press('Enter');
  await expect(page.getByLabel('Forget memory')).toContainText('Use Prisma');
  await page.screenshot({ path: testInfo.outputPath('forget.png'), animations: 'disabled' });
  expect(calls).toEqual([{ text: 'prisma' }]);
  await page.setViewportSize({ width: 390, height: 780 });
  await field.fill('/');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('phone.png'), animations: 'disabled' });
});
