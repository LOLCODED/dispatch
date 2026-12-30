import { test, expect } from './fixtures.mjs';
import { visit } from './devices-state.mjs';
import { readyRun } from './ui-helpers.mjs';

const music = { id: 'b1', name: 'Music', projectIds: ['a1', 'a2', 'a3'] };
const repositories = [['a1', 'player'], ['a2', 'api'], ['a3', 'infra'], ['a4', 'notes']].map(([id, name]) => ({ id, name, repositoryPath: `/code/${name}` }));
const list = page => page.locator('.chat-list');
const section = (page, name) => list(page).getByRole('region', { name, exact: true });
const settings = (page, key) => page.evaluate(name => JSON.parse(localStorage.getItem(name)), key);

function chat(index, title, ids = [], extra = {}) {
  const at = new Date(Date.UTC(2026, 0, 2) - index * 60000).toISOString(), [projectId = 'home', ...rest] = ids;
  return { id: `c${index.toString(16).padStart(4, '0')}`, mode: 'live', kind: ids.length ? 'change' : 'answer', title, status: 'ready', projectId, project: { name: 'x' }, repositories: rest.map(id => ({ projectId: id })), createdAt: at, startedAt: at, finishedAt: at, ...extra };
}

function applyItem(state, key, change) {
  const run = state.runs.find(item => item.id === key), item = state.board.items[key] ??= {};
  for (const field of ['pinned', 'title', 'home']) if (field in change) change[field] ? item[field] = change[field] : delete item[field];
  if (change.settled) item.done = { runId: run.id };
  if (change.settled === false) { delete item.done; item.reopened = { runId: run.id }; }
  if (change.seen) item.seenRunId = run.id;
  return { key, item };
}

async function seeded(page, request, runs, preferences = {}) {
  const original = await (await request.get('/api/workspace')).json();
  const state = { ...original, desktop: true, homeProjectId: 'home', projects: repositories, runs, tasks: [], board: { folders: [], items: {}, seenFrom: '2026-01-01T23:57:30Z' }, sessions: [], activity: [], workflows: [], extensions: [] };
  state.preferences = { unset: [], values: { ...original.preferences.values, 'desktop.workspaces': [], 'desktop.projectOrder': [], 'desktop.dismissedOffers': [], 'desktop.scope': '', ...preferences } };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; return route.fulfill({ json: {} }); });
  await page.route('/api/board/items/*', route => route.fulfill({ json: applyItem(state, route.request().url().split('/').at(-1), route.request().postDataJSON()) }));
  return state;
}

const everyday = () => [
  chat(1, 'Sync playlists between devices', ['a1', 'a2'], { status: 'blocked', question: 'Which edit wins?' }),
  chat(2, 'Dock spacing on small phones', ['a1']), chat(3, 'Cover art cache', ['a2']), chat(4, 'Gapless playback', ['a1']),
  chat(5, 'Move deploys to the new host', ['a3', 'a2']), chat(6, 'Weekly notes template', ['a4'], { status: 'implementing', finishedAt: null }),
  chat(7, 'How should I back up the Pi?'), chat(8, 'Compare two routers'),
];

async function openChat(page, request, state, change = {}) {
  const run = { ...await readyRun(request, 'Seeded conversation'), linked: [], ...change };
  await page.route(`/api/runs/${run.id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(run)}\n\n` }));
  Object.assign(state.runs[0], { id: run.id });
  await page.goto(`/chat/${run.id}`);
}

test('200 chats stay grouped, bounded and scroll inside the sidebar', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const runs = [...everyday(), ...Array.from({ length: 192 }, (_, index) => chat(index + 10, `Older chat ${index + 1}`, [[], ['a1'], ['a2', 'a3'], ['a4']][index % 4]))];
  await seeded(page, request, runs, { 'desktop.workspaces': [music] });
  await page.goto('/');
  const group = section(page, 'Music');
  await expect(group.getByRole('listitem')).toHaveCount(3);
  await expect(section(page, 'notes').getByRole('listitem')).toHaveCount(3);
  await expect(group.getByRole('link', { name: /Sync playlists/ })).toContainText('player api');
  const box = await page.evaluate(() => ({ page: document.documentElement.scrollHeight - innerHeight, list: document.querySelector('.chat-scroll').scrollHeight > document.querySelector('.chat-scroll').clientHeight }));
  expect(box).toEqual({ page: 0, list: true });
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('200-chats.png') });
  await group.getByRole('button', { name: /^Music/ }).click();
  await expect(group.getByRole('listitem')).toHaveCount(0);
  await page.reload();
  await expect(section(page, 'Music').getByRole('listitem')).toHaveCount(0);
  await expect(section(page, 'Music').getByRole('img', { name: 'Needs you' })).toBeVisible();
  await section(page, 'Music').getByRole('button', { name: /^Music/ }).click();
  await section(page, 'Music').getByRole('link', { name: /^All \d+ chats$/ }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('Music'); await expect(page.getByRole('main').getByRole('listitem').first()).toContainText('Music');
});

test('Chats needing you filter in place, and archiving can be undone', { tag: '@ui' }, async ({ page, request }) => {
  await seeded(page, request, everyday(), { 'desktop.workspaces': [music] });
  await page.goto('/');
  const needs = list(page).getByRole('button', { name: /1 needs you/ });
  await needs.click();
  await expect(list(page).getByRole('listitem')).toHaveCount(1);
  await needs.click();
  const row = section(page, 'Chats').getByRole('listitem').filter({ hasText: 'Compare two routers' });
  await row.hover();
  await expect(row.locator('time')).toHaveText(/^(now|\d+(m|h|d|w|mo|y))$/);
  await expect(row.getByRole('button')).toHaveCount(1);
  await row.getByRole('button', { name: 'More for Compare two routers' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(row).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row).toHaveCount(1);
});

test('A project stays when its last chat is archived, and keeps the chat within reach', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await seeded(page, request, everyday(), { 'desktop.workspaces': [music] });
  await page.goto('/');
  const music1 = section(page, 'Music'), chats = music1.getByRole('listitem');
  await expect(chats.first()).toBeVisible();
  let before = 0;
  for (; await chats.count(); before++) {
    await chats.first().hover();
    await chats.first().getByRole('button', { name: /^More for / }).click(); await page.getByRole('menuitem', { name: 'Archive' }).click();
    await expect(list(page).getByRole('link', { name: `${before + 1} archived`, exact: true })).toBeVisible();
  }
  await expect(music1).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('archived.png') });
  await music1.getByRole('link', { name: `All ${before} chats` }).click();
  const found = page.getByRole('main').getByRole('listitem'); await expect(found).toHaveCount(before);
  await page.getByRole('checkbox', { name: `Select all ${before}` }).check(); await page.getByRole('button', { name: `Bring back ${before}` }).click();
  await expect(page.getByRole('status').filter({ hasText: `Brought back ${before} chats` })).toBeVisible(); await expect(chats.first()).toBeVisible();
});

const monthsBack = (index, days) => { const at = new Date(Date.UTC(2026, 11, 27, 9) - days * 86_400_000 - index * 60_000).toISOString(); return { createdAt: at, startedAt: at, finishedAt: at }; };
const words = ['Compare two routers', 'Plan the trip', 'Rename the photos', 'Write a cover letter', 'Fix the printer', 'Soup for six people'];
// Two years of use: 2,000 chats, 36 projects, most of them left alone for long.
async function twoYears(page, request) {
  await page.clock.setFixedTime(new Date(Date.UTC(2026, 11, 27, 12)));
  const names = Array.from({ length: 36 }, (_, index) => ['Player', 'Billing', 'Website', 'Home lab', 'Notes', 'Wingsuit'][index] ?? `Side project ${index}`), groups = names.map((name, index) => ({ id: `e${index.toString(16).padStart(2, '0')}`, name, projectIds: [] }));
  const runs = Array.from({ length: 2000 }, (_, index) => { const own = index % 2 ? groups[Math.floor(index / 2) % 36] : null, place = own ? groups.indexOf(own) : 0; return chat(index, `${words[index % 6]} ${index}`, [], { ...monthsBack(index, own ? place * 8 + Math.floor(index / 72) * 20 : Math.floor(index / 3)), ...(own && { workspaceId: own.id }), ...(index === 3 && { status: 'blocked', question: 'Which one?' }) }); });
  const state = await seeded(page, request, runs, { 'desktop.workspaces': [...groups, { id: 'f1', name: 'Tunes', projectIds: ['a1'] }, { id: 'f2', name: 'Music player', projectIds: ['a1'] }] });
  for (const run of runs.slice(900)) state.board.items[run.id] = { done: { runId: run.id } };
  state.board.seenFrom = '2027-01-01T00:00:00Z';
  return state;
}

for (const [size, viewport, path] of [['wide', { width: 1280, height: 1000 }, '/'], ['phone', { width: 390, height: 844 }, '/chats']]) test(`After two years the sidebar is still short, and older chats follow on scrolling (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); if (size === 'wide') await page.emulateMedia({ colorScheme: 'dark' });
  await twoYears(page, request); await visit(page, path); await expect(page.locator('.reveal')).toHaveCount(0);
  await expect(list(page).getByRole('button', { name: '1 needs you' })).toBeVisible();
  await expect(section(page, 'Billing').getByRole('listitem')).toHaveCount(0); await expect(section(page, 'Billing').getByRole('img', { name: 'Needs you' })).toBeVisible();
  await expect(section(page, 'Player').getByRole('listitem')).toHaveCount(3);
  const quiet = list(page).getByRole('button', { name: /quiet projects$/ }); await expect(quiet).toBeVisible(); expect(await list(page).locator('.chat-folder:visible').count()).toBeLessThan(10);
  const loose = section(page, 'Chats'); await expect(loose.getByRole('heading').first()).toHaveText('Today'); await expect(loose.getByRole('listitem')).toHaveCount(40);
  await page.screenshot({ path: testInfo.outputPath(`two-years-${size}.png`), animations: 'disabled' });
  await loose.getByRole('status', { name: 'Loading older chats' }).scrollIntoViewIfNeeded(); await expect.poll(() => loose.getByRole('listitem').count()).toBeGreaterThan(40);
  await page.locator('.chat-scroll:visible').evaluate(element => element.scrollTo(0, element.scrollHeight)); await expect.poll(() => loose.getByRole('listitem').count()).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath(`scrolled-${size}.png`), animations: 'disabled' });
  await quiet.click(); await expect.poll(() => list(page).locator('.chat-folder:visible').count()).toBeGreaterThan(30);
});

for (const [size, viewport] of [['wide', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 844 }]]) test(`All chats can be searched, picked together and tidied up, with a way back (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); const state = await twoYears(page, request); await visit(page, '/chats/all');
  const main = page.getByRole('main'), tidy = main.getByRole('region', { name: 'Tidy up' }), archived = () => Object.values(state.board.items).filter(item => item.done).length, before = archived();
  await expect(tidy.getByRole('listitem')).toHaveCount(2); await expect(tidy).toContainText('“Music player” and “Tunes” look like one project');
  await main.getByRole('listitem').filter({ hasText: 'Plan the trip 1' }).first().getByRole('checkbox').check();
  await expect(main.getByRole('toolbar', { name: 'Selected chats' })).toContainText('1 selected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`all-chats-${size}.png`), animations: 'disabled' });
  await tidy.getByRole('button', { name: 'Look' }).first().click(); await expect(main.getByText(/chats with nothing left to do/)).toBeVisible(); expect(archived()).toBe(before);
  await page.screenshot({ path: testInfo.outputPath(`look-${size}.png`), animations: 'disabled' });
  await main.getByRole('button', { name: /^Archive \d+$/ }).click(); await expect(main.getByRole('status').filter({ hasText: /^Archived \d+ chats/ })).toBeVisible(); expect(archived()).toBeGreaterThan(before + 100);
  await main.getByRole('button', { name: 'Undo' }).click(); await expect.poll(archived).toBe(before);
  await main.getByRole('button', { name: 'Join them' }).click(); await expect.poll(() => state.preferences.values['desktop.workspaces'].filter(group => ['Tunes', 'Music player'].includes(group.name)).length).toBe(1);
  await main.getByRole('button', { name: 'Undo' }).click(); await expect.poll(() => state.preferences.values['desktop.workspaces'].filter(group => ['Tunes', 'Music player'].includes(group.name)).length).toBe(2);
  await main.getByLabel('Find a chat').fill('printer 4'); await expect(main.getByRole('listitem').filter({ hasNotText: 'printer 4' }).filter({ has: page.getByRole('checkbox') })).toHaveCount(0);
});

test('A chat can be pinned, renamed and moved, and projects reorder by drag', { tag: '@ui' }, async ({ page, request }) => {
  const state = await seeded(page, request, everyday(), { 'desktop.workspaces': [music] });
  await page.goto('/');
  const more = async (title, action) => {
    await list(page).getByRole('listitem').filter({ hasText: title }).hover();
    await list(page).getByRole('button', { name: `More for ${title}` }).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await more('Compare two routers', 'Pin');
  await expect(section(page, 'Pinned').getByRole('listitem')).toHaveCount(1);
  await more('Compare two routers', 'Rename');
  await page.getByLabel('Chat name').fill('Router choice');
  await page.keyboard.press('Enter');
  await expect(section(page, 'Pinned')).toContainText('Router choice');
  await more('Weekly notes template', 'Move to');
  await page.getByRole('menuitem', { name: 'Music', exact: true }).click();
  await expect(section(page, 'Music')).toContainText('Weekly notes template');
  expect(state.board.items.c0006.home).toBe('b1');
  state.runs.push(chat(20, 'Another note', ['a4']));
  await expect(section(page, 'notes')).toBeVisible();
  await section(page, 'notes').locator('header').dragTo(section(page, 'Music').locator('header'));
  await expect.poll(() => settings(page, 'dispatch-project-order')).toEqual(['repo:a4', 'b1']);
  await expect(page.locator('.drag-held')).toHaveCount(0);
  const below = await section(page, 'Music').boundingBox(), held = await section(page, 'notes').boundingBox();
  await page.mouse.move(held.x + 30, held.y + 12); await page.mouse.down(); await page.mouse.move(below.x + 30, below.y + 40, { steps: 6 });
  await expect(page.locator('.drag-held')).toBeVisible();
  await expect.poll(async () => (await section(page, 'Music').boundingBox()).y).toBeLessThan(below.y - 10);
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect(page.locator('.drag-held')).toHaveCount(0);
  await expect.poll(async () => Math.round((await section(page, 'Music').boundingBox()).y - below.y)).toBe(0);
  expect(await settings(page, 'dispatch-project-order')).toEqual(['repo:a4', 'b1']);
});

test('A chat that changes two repositories offers a project, and Undo takes it back', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday());
  await openChat(page, request, state);
  const offer = page.getByRole('form', { name: 'Suggested project' });
  await expect(offer).toContainText('This chat works in player and api.');
  await page.screenshot({ path: testInfo.outputPath('offer.png') });
  await offer.getByLabel('Name').fill('Music');
  await offer.getByRole('button', { name: 'Group' }).click();
  await expect(section(page, 'Music').getByRole('listitem')).toHaveCount(3);
  await page.getByRole('main').getByRole('button', { name: 'Undo' }).click();
  await expect(section(page, 'Music')).toHaveCount(0);
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(section(page, 'Chats')).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test('A second refusal stops that kind of suggestion and can be taken back', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday(), { 'desktop.groupRefusals': { repositories: 1 } });
  await openChat(page, request, state);
  await page.getByRole('form', { name: 'Suggested project' }).getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('main')).toContainText('No more suggestions about repositories.');
  await page.screenshot({ path: testInfo.outputPath('stopped.png') });
  await expect.poll(() => state.preferences.values['desktop.groupRepositories']).toBe('never');
  await page.getByRole('button', { name: 'Keep suggesting' }).click();
  await expect.poll(() => state.preferences.values['desktop.groupRepositories']).toBe('ask');
});

test('Two chats about one ticket group under it, even from another project', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const about = { ticketLabel: 'AB#9999', workspaceId: 'b1' };
  const state = await seeded(page, request, [chat(1, 'Due date is a day off', ['a2'], { ...about, ticketTitle: 'Late invoices' }), chat(2, 'Late banner on invoices', ['a1'], about), ...everyday().slice(2)], { 'desktop.workspaces': [music] });
  await openChat(page, request, state);
  const offer = page.getByRole('form', { name: 'Suggested project' });
  await expect(offer).toContainText('2 chats are about AB#9999.');
  await page.screenshot({ path: testInfo.outputPath('ticket-offer.png') });
  await offer.getByRole('button', { name: 'Group' }).click();
  await expect(section(page, 'AB#9999').getByRole('listitem')).toHaveCount(2);
  await expect(section(page, 'AB#9999')).toContainText('Late invoices');
  await page.screenshot({ path: testInfo.outputPath('ticket-grouped.png') });
});

test('A project is made by hand, takes repositories and starts chats scoped to it', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday());
  await page.goto('/');
  await list(page).getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('AB#1234');
  await dialog.getByRole('button', { name: 'Repositories' }).click();
  await page.getByRole('option', { name: 'player' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toContainText('Chats that mention AB#1234 are filed here');
  await page.screenshot({ path: testInfo.outputPath('project.png') });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(section(page, 'AB#1234')).toContainText('Dock spacing on small phones');
  expect(state.preferences.values['desktop.workspaces'][0].ticket).toBe('AB#1234');
  await section(page, 'AB#1234').locator('header').hover();
  await section(page, 'AB#1234').getByRole('button', { name: 'New chat in AB#1234' }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('AB#1234');
  expect(state.preferences.values['desktop.scope']).toBe(state.preferences.values['desktop.workspaces'][0].id);
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toHaveCount(0);
});

test('Search finds words inside messages and shows where', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await seeded(page, request, everyday(), { 'desktop.workspaces': [music] });
  await page.route(/\/api\/director\/search/, route => route.fulfill({ json: [{ id: 'c0003', title: 'Cover art cache', excerpt: 'refuses bursts, so I \u0001retry\u0002 after 30 seconds' }] }));
  await page.goto('/');
  await expect(section(page, 'Music')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox', { name: 'Find work or commands' }).fill('retry');
  const found = page.getByRole('dialog').getByRole('link', { name: /Cover art cache/ });
  await expect(found.locator('mark')).toHaveText('retry');
  await page.screenshot({ path: testInfo.outputPath('search.png') });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/chat\/c0003$/);
});

test('On a phone the list is its own page with touch-sized rows', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seeded(page, request, everyday(), { 'desktop.workspaces': [music] });
  await page.goto('/');
  await page.getByRole('link', { name: 'Chats', exact: true }).click();
  const link = page.getByRole('main').getByRole('link', { name: /Sync playlists/ });
  await expect(link).toBeVisible();
  expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('phone.png') });
});

test('A chat shows its tool calls and browser steps as they happen', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday());
  const steps = [
    { seq: 1, kind: 'tool.call', callId: '1', name: 'Bash', input: { command: 'npm run dev' } }, { seq: 2, kind: 'tool.result', callId: '1', output: 'ready' },
    { seq: 3, kind: 'browser.step', tool: 'dispatch_browser_navigate', args: { url: 'http://localhost:5173/invoices' } }, { seq: 4, kind: 'browser.step', tool: 'dispatch_browser_click', args: { ref: 'e4' }, target: { label: 'Paid' } },
  ].map(step => ({ ...step, id: String(step.seq), at: '2026-01-02T00:00:00.000Z', turn: { attempt: 1, role: 'worker' } }));
  await page.route(/\/api\/runs\/[^/]+\/steps/, route => route.fulfill({ json: { steps, next: null, total: 4 } }));
  await openChat(page, request, state, { kind: 'answer', director: true, status: 'implementing', finishedAt: null, summary: null, baseSha: null, stepCount: 4, stepSummary: { total: 4, tools: 1, browser: 2 }, checks: [], artifacts: [], events: [] });
  const log = page.getByRole('region', { name: 'Work log' });
  await expect(log.locator('.work-step')).toHaveText([/npm run dev.*ready/s, /Open localhost:5173\/invoices/, /Click Paid/]);
  const tiles = page.getByRole('group', { name: 'Tiles' });
  await expect(tiles.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true');
  await tiles.getByRole('button', { name: 'Chat' }).click();
  const line = log.getByRole('button', { name: 'Working' });
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await expect(log.locator('.work-shell')).toContainText('$ npm run dev');
  expect(await tiles.getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label')))).toEqual(['Chat', 'Live', 'Terminal']);
  await page.screenshot({ path: testInfo.outputPath('work-log.png') });
});

test('A server call opens in the chat where it happened, and Live keeps the browser and sub-chats together', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday());
  const view = { type: 'http', request: { method: 'GET', url: 'app:/api/cart', resolved: 'http://localhost:5173/api/cart', headers: {} }, response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"total":35}', bodyLength: 12 } };
  const steps = [
    { seq: 1, kind: 'tool.call', callId: '1', name: 'Bash', input: { command: 'npm test' } }, { seq: 2, kind: 'tool.result', callId: '1', output: '42 passed' },
    { seq: 3, kind: 'tool.call', callId: '2', name: 'dispatch_http', input: { method: 'GET', url: 'app:/api/cart' } }, { seq: 4, kind: 'tool.result', callId: '2', output: '200', view, durationMs: 34 },
    { seq: 5, kind: 'browser.step', tool: 'dispatch_browser_navigate', args: { url: 'http://localhost:5173/cart' } },
  ].map(step => ({ ...step, id: String(step.seq), at: '2026-01-02T00:00:00.000Z', turn: { attempt: 1, role: 'worker' } }));
  await page.route(/\/api\/runs\/[^/]+\/steps/, route => route.fulfill({ json: { steps, next: null, total: 5 } }));
  await openChat(page, request, state, { kind: 'answer', director: true, status: 'implementing', finishedAt: null, summary: null, baseSha: null, stepCount: 5, stepSummary: { total: 5, tools: 2, browser: 1 }, checks: [], artifacts: [], events: [], subagents: [{ id: 'a', title: 'Write the tests', status: 'completed' }] });
  const log = page.getByRole('region', { name: 'Work log' });
  await page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Chat' }).click();
  await log.getByRole('button', { name: 'Working' }).click();
  await log.getByRole('button', { name: /GET.*api\/cart/ }).click();
  await expect(log.locator('.backend-code')).toContainText('"total": 35');
  await page.screenshot({ path: testInfo.outputPath('server-call.png'), animations: 'disabled' });
  await page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Live' }).click();
  await expect(page.getByRole('tablist', { name: 'Live views' }).getByRole('tab')).toHaveText(['Preview', 'Sub-chats']);
  await page.getByRole('tab', { name: 'Sub-chats' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Sub-chats' })).toContainText('Write the tests');
  await expect(page.getByRole('tab', { name: 'Sub-chats' })).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: testInfo.outputPath('live.png'), animations: 'disabled' });
});

const commandTurn = (state, extra = {}) => ({ kind: 'answer', director: true, baseSha: null, checks: [], artifacts: [], events: [], status: 'implementing', finishedAt: null, summary: null,
  interactions: [{ id: 'ask-1', kind: 'command', source: 'command', status: state === 'waiting' ? 'pending' : 'answered', createdAt: '2026-01-02T00:00:00.000Z',
    questions: [{ id: 'command', question: 'Run this?', options: [{ label: 'I ran it myself' }, { label: 'Not now' }] }], command: { text: 'sudo apt install smartmontools', reason: 'This installs `smartctl`.', state, ...extra } }] });

test('A command waits in the chat until its owner runs it', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, everyday()), sent = [];
  await page.route(/\/api\/runs\/[^/]+\/(?:command|respond)$/, route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await openChat(page, request, state, commandTurn('waiting'));
  const card = page.getByRole('region', { name: 'Command for you to run' });
  await expect(card).toContainText('sudo apt install smartmontools');
  expect(sent).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('command.png') });
  await card.getByRole('button', { name: 'Run here' }).click();
  await expect.poll(() => sent).toEqual([{ requestId: 'ask-1', action: 'run' }]);
  await card.getByRole('button', { name: 'I ran it myself' }).click();
  await expect.poll(() => sent.at(-1)).toEqual({ requestId: 'ask-1', answers: { command: 'I ran it myself' } });
});

test('A command that ran stays in the chat with what it said', { tag: '@ui' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await seeded(page, request, everyday());
  await openChat(page, request, state, commandTurn('done', { worked: false, output: 'Unable to locate package' }));
  const card = page.getByRole('region', { name: 'Command · It did not work' });
  await expect(card).toContainText('Unable to locate package');
  await expect(card.getByRole('button', { name: 'Run here' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const parkedPlan = (runId, extra = {}) => ({ id: 'a0b1', chat: runId, runId, latestRunId: runId, state: 'offered', reason: 'You are out on Sunday.', at: new Date(2026, 0, 4, 10).toISOString(), place: { name: 'homeserver', staysOn: true },
  steps: [{ name: 'Set up the mirror', password: true, on: true }, { name: 'Copy everything over', note: 'About 80 minutes', on: true }, { name: 'Erase the old drive', note: 'Cannot be undone, so it is up to you', on: false }], ...extra });

async function openParked(page, request, extra, more) {
  await page.clock.setFixedTime(new Date(2026, 0, 2, 21));
  const state = await seeded(page, request, everyday()), sent = [];
  await page.route('/api/parked/*', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  const { id } = await readyRun(request, 'Seeded conversation');
  state.parked = [parkedPlan(id, extra)]; Object.assign(state, more?.(id));
  Object.assign(state.runs[0], { status: 'ready', question: null, ...(extra && { parked: { state: extra.state, at: state.parked[0].at, after: Boolean(extra.after) } }) });
  await openChat(page, request, state, { id, kind: 'answer', director: true, baseSha: null, checks: [], artifacts: [], events: [], summary: 'Then Sunday fits well.' });
  return { sent, state };
}

test('An offer to park a chat sets the day, any time and the steps', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { sent } = await openParked(page, request), card = page.getByRole('region', { name: 'Park this until' });
  await expect(card.getByRole('button', { name: 'Start, but wait for my password' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('offer.png') });
  await card.getByRole('button', { name: /Change the time/ }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: 'Tuesday, February 3' }).click();
  await page.getByRole('button', { name: 'Time: 10 AM' }).click();
  await page.getByRole('textbox', { name: 'Type a time' }).fill('1:13');
  await page.screenshot({ path: testInfo.outputPath('time.png') });
  await page.getByRole('textbox', { name: 'Type a time' }).press('Enter');
  await page.screenshot({ path: testInfo.outputPath('calendar.png') });
  await page.getByRole('button', { name: 'Feb 3, 1:13 PM', exact: true }).click();
  await card.getByRole('checkbox', { name: /Set up the mirror/ }).uncheck();
  await card.getByRole('button', { name: 'Do 1 step without me' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'park', at: new Date(2026, 1, 3, 13, 13).toISOString(), steps: [1] }]);
});

test('A parked chat stays in the list and open, and can be changed or started', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { sent } = await openParked(page, request, { state: 'waiting', mode: 'start' });
  await expect(page.getByRole('status').filter({ hasText: 'Parked until Sunday, 10 AM' })).toContainText('I will do 2 steps then.');
  await expect(list(page).getByRole('img', { name: 'Parked until Sunday, 10 AM' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /Reply|Continue|message/i }).first()).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('parked.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('button', { name: 'Just remind me' }).click();
  await expect.poll(() => sent[0]?.action).toBe('remind');
  await page.getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Next' }).getByRole('link')).toContainText('Set up the mirror and 1 more');
  await page.screenshot({ path: testInfo.outputPath('workflows.png') });
});

for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) test(`A plan can wait for background work instead of a time (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport);
  const jobs = chat => [{ id: 'job-1', chat, runId: chat, name: 'Find the missing songs on Soulseek', state: 'running', at: new Date(2026, 0, 2, 20).toISOString(), startedAt: new Date(2026, 0, 2, 20).toISOString(), progress: { done: 127, total: 297 }, minutesLeft: 27 }];
  const { sent } = await openParked(page, request, { state: 'waiting', mode: 'start' }, chat => ({ jobs: jobs(chat) }));
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('button', { name: /Change the time/ }).click();
  await page.screenshot({ path: testInfo.outputPath(`pick-${size}.png`), animations: 'disabled' });
  await page.getByRole('button', { name: /^When “Find the missing songs on Soulseek” is done/ }).click();
  const card = page.getByRole('region', { name: 'Change the plan' });
  await expect(card).toContainText('Starts as soon as it ends, about 27 min left.');
  await page.screenshot({ path: testInfo.outputPath(`waits-${size}.png`), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Start, but wait for my password' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'park', after: ['job-1'], steps: [0, 1] }]);
});

test('A chat parked on background work says what it waits for', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const jobs = chat => [{ id: 'job-1', chat, runId: chat, name: 'Copy the drive', state: 'running', at: new Date(2026, 0, 2, 20).toISOString(), startedAt: new Date(2026, 0, 2, 20).toISOString(), minutesLeft: 27 }];
  await openParked(page, request, { state: 'waiting', mode: 'start', at: undefined, after: ['job-1'] }, chat => ({ jobs: jobs(chat) }));
  await expect(page.getByRole('status').filter({ hasText: 'Parked until “Copy the drive” is done' })).toContainText('About 27 min left. I will do 2 steps then.');
  await expect(list(page).getByRole('img', { name: 'Parked until its background work is done' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('bar.png'), animations: 'disabled' });
  const bar = page.locator('.parked-work'); await expect(page.getByRole('region', { name: 'Background jobs', exact: true })).toHaveCount(0);
  await bar.getByRole('button', { name: 'Show the background jobs' }).click(); await expect(bar.getByRole('listitem')).toHaveText([/Copy the drive/, /Set up the mirror/, /Copy everything over/]);
  await page.screenshot({ path: testInfo.outputPath('bar-open.png'), animations: 'disabled' });
  await page.getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Now', exact: true })).toContainText('does this in the chat when “Copy the drive” is done');
});

test('A plan that did not run asks what to do, also on a phone', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { sent } = await openParked(page, request, { state: 'missed', mode: 'start', at: new Date(2026, 0, 2, 2).toISOString() });
  const card = page.getByRole('region', { name: 'This did not run' });
  await expect(card).toContainText('today, 2 AM, but dispatch was not running. Nothing has started.');
  await page.screenshot({ path: testInfo.outputPath('missed.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Pick a new time' }).click();
  await expect(card.getByRole('button', { name: /Change the time/ })).toHaveText('Tomorrow, 2 AM');
  await card.getByRole('button', { name: 'Back' }).click();
  await card.getByRole('button', { name: 'Do 2 steps now' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'start', steps: [0, 1] }]);
});

test('A plan that was moved again and again asks what still matters', { tag: '@ui' }, async ({ page, request }) => {
  const { sent } = await openParked(page, request, { state: 'due', mode: 'remind', moved: 2, at: new Date(2026, 0, 2, 20).toISOString() }), card = page.getByRole('region', { name: 'This keeps moving' });
  await expect(card).toContainText('What still matters?');
  await card.getByRole('button', { name: 'Let it go' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'drop' }]);
});

test('A command types itself out once, not again on coming back to the chat', { tag: '@ui' }, async ({ page, request }) => {
  const state = await seeded(page, request, everyday()), turn = commandTurn('waiting');
  turn.interactions[0].createdAt = new Date(Date.now() + 60_000).toISOString();
  turn.interactions[0].command.text = `echo ${'a long command '.repeat(20)}`;
  await openChat(page, request, state, turn);
  const typing = page.locator('.command-shell[data-typing]'), card = page.getByRole('region', { name: 'Command for you to run' });
  await expect(typing).toBeVisible();
  await expect(typing).toHaveCount(0);
  await page.evaluate(() => { window.replayed = 0; new MutationObserver(() => { if (document.querySelector('[data-typing]')) window.replayed++; }).observe(document.body, { subtree: true, childList: true, attributes: true }); });
  await page.getByRole('link', { name: 'Library' }).click();
  await expect(card).toHaveCount(0);
  await page.goBack();
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => window.replayed)).toBe(0);
});
