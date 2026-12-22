import { test, expect } from './fixtures.mjs';

const at = minute => `2026-01-02T09:${String(minute).padStart(2, '0')}:00.000Z`;
const turn = (id, previous, extra) => ({ id, chat: 'a1', previous, device: 'd1', deviceName: 'Work laptop', title: 'Late banner on invoices', status: 'ready', provider: 'claude', model: 'opus', files: [], branch: null, commit: null, pushed: false, pr: null, repositories: [{ name: 'billing', remote: 'example.com/team/billing' }], ...extra });
const turns = [
  turn('a1', null, { request: 'Why does the banner show on paid invoices?', answer: 'The banner compares the **due date** only. It never checks `paidAt`.', createdAt: at(1), finishedAt: at(2) }),
  turn('a2', 'a1', { request: 'Fix it and add a test.', answer: 'The banner now needs an unpaid invoice.\n\n- Added a test for a paid, overdue invoice.', files: ['web/banner.tsx', 'web/banner.test.tsx'], branch: 'fix/late-banner', commit: 'abc', createdAt: at(5), finishedAt: at(9) }),
];
const thread = { id: 'a1', chat: 'a1', forkOf: null, named: false, filed: false, decided: false, title: 'Late banner on invoices', pinned: false, settled: false, project: { name: 'AB#9999', ticket: 'AB#9999', title: null }, repositories: ['billing'], turnIds: ['a1', 'a2'],
  latest: { id: 'a2', device: 'd1', deviceName: 'Work laptop', status: 'ready', finishedAt: at(9), here: false } };
const connected = { state: 'connected', origin: 'https://sync.example.test', name: 'Home PC', syncedAt: at(10), waiting: 0, problem: null, threads: [thread] };

async function seeded(page, request, shared) {
  const original = await (await request.get('/api/workspace')).json();
  const state = { ...original, desktop: true, runs: [], tasks: [], projects: [], board: { folders: [], items: {} }, sessions: [], activity: [], workflowChecks: {}, workflows: [], shared };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/shared/chats/a1', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...thread, here: false, turns, missing: [{ name: 'billing', remote: 'example.com/team/billing', path: null }] } });
    Object.assign(state.shared.threads[0], route.request().postDataJSON());
    return route.fulfill({ json: { changed: true } });
  });
  return state;
}

for (const [size, viewport] of [['wide', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]])
  test(`A chat from another device reads in full and continues here (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
    await page.setViewportSize(viewport);
    await seeded(page, request, structuredClone(connected));
    let sent;
    await page.route('/api/shared/chats/a1/messages', route => { sent = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { id: 'b1' } }); });
    await page.goto('/');
    if (size === 'phone') await page.getByRole('link', { name: 'Chats', exact: true }).click();
    await page.locator('.chat-list').getByRole('region', { name: 'AB#9999' }).filter({ visible: true }).getByRole('link', { name: /Late banner/ }).click();
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Late banner on invoices' })).toBeVisible();
    await expect(main).toContainText('You · Work laptop');
    await expect(main).toContainText('Not pushed. The changes are only on Work laptop.');
    await expect(main.getByRole('status')).toContainText('Not on this device: billing');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`shared-${size}.png`) });
    await expect(main.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await main.getByLabel('Reply').fill('Does this cover refunds?');
    await main.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/chat\/b1$/);
    expect(sent).toEqual({ input: 'Does this cover refunds?' });
  });

test('A chat from another device can be pinned and renamed from the sidebar', { tag: '@ui' }, async ({ page, request }) => {
  const state = await seeded(page, request, structuredClone(connected));
  await page.goto('/');
  const row = page.locator('.chat-list').getByRole('listitem').filter({ hasText: 'Late banner' });
  await row.hover();
  await row.getByRole('button', { name: /^More for/ }).click();
  await page.getByRole('menuitem', { name: 'Pin' }).click();
  await expect.poll(() => state.shared.threads[0].pinned).toBe(true);
  await expect(page.locator('.chat-list').getByRole('region', { name: 'Pinned' })).toContainText('Late banner');
});

test('Sharing starts from settings, says what leaves the device and can stop', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await seeded(page, request, { state: 'local' }), calls = [];
  await page.route('/api/shared/connect', route => { calls.push(route.request().postDataJSON()); state.shared = structuredClone(connected); return route.fulfill({ json: {} }); });
  await page.route('/api/shared/disconnect', route => { calls.push(route.request().postDataJSON()); state.shared = { state: 'local' }; return route.fulfill({ json: {} }); });
  await page.goto('/setup#sharing');
  const panel = page.locator('#sharing');
  await expect(panel).toContainText('Nothing leaves this device');
  await panel.getByLabel('Server address').fill('https://sync.example.test');
  await panel.getByLabel('Name of this device').fill('Home PC');
  await panel.getByLabel('Pairing code').fill('sample-code');
  await page.screenshot({ path: testInfo.outputPath('sharing-connect.png') });
  await panel.getByRole('button', { name: 'Share this profile' }).click();
  await expect(panel.getByRole('status')).toHaveText('Up to date');
  await page.screenshot({ path: testInfo.outputPath('sharing-connected.png') });
  await panel.getByLabel('Also delete from the server').click();
  await panel.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(panel).toContainText('Nothing leaves this device');
  expect(calls).toEqual([{ origin: 'https://sync.example.test', name: 'Home PC', code: 'sample-code' }, { erase: true }]);
});
