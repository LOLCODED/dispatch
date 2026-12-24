import { mkdtemp, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { clientDevices, openDevices, shed } from './devices-state.mjs';
import { test, expect } from './fixtures.mjs';

async function desktop(page, request) {
  const { projects } = await (await request.get('/api/workspace')).json(), like = projects.find(project => project.name === 'Smoke repository');
  await request.post('/api/connectors', { data: { id: 'kit', enabled: true, actions: { start: false } } });
  await request.post(`/api/projects/${like.id}/connectors`, { data: { codehost: { enabled: true } } }).then(response => expect(response.ok()).toBe(true));
  await page.route('/api/workspace', async route => {
    const state = await (await route.fetch()).json();
    await route.fulfill({ json: { ...state, desktop: true, board: { folders: [], items: {}, ...state.board }, sessions: [], activity: [], workflows: [], shared: {}, devices: undefined } });
  });
  return like;
}

test('New sketch turns on its switch, makes the repository and waits with the idea in a new chat', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const folder = await mkdtemp(join(homedir(), 'dispatch-starter-e2e-')), like = await desktop(page, request);
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'New sketch' }).click();
    const modal = page.getByRole('dialog', { name: 'New sketch' });
    await modal.getByLabel('Name', { exact: true }).fill('Paper Boat');
    await modal.getByLabel('Idea').fill('Folds itself when you tap it.');
    await modal.getByLabel('In folder').fill(folder);
    await expect(modal.getByRole('button', { name: 'Create' })).toBeDisabled();
    await modal.getByRole('button', { name: 'Turn on' }).click();
    await expect(modal.getByRole('button', { name: 'Turn on' })).toHaveCount(0);
    await modal.getByLabel('Also create the private repository').check();
    await expect(modal.getByText('Create private repositories is turned off')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('starter-form.png') });
    await modal.getByRole('button', { name: 'Turn on' }).click();
    await modal.getByRole('button', { name: 'Create' }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByPlaceholder(/./).first()).toHaveValue(/Start Paper Boat\. Folds itself/);
    await expect(page.locator('.choice-note', { hasText: 'Paper Boat' })).toBeVisible();
    const note = page.locator('.notice', { hasText: 'Paper Boat' });
    await expect(note).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('starter-chat.png') });
    await page.reload(); await expect(note).toBeVisible();
    await note.getByRole('button', { name: 'Try again' }).click(); await expect(note.getByRole('button', { name: 'Try again' })).toBeEnabled();
    await page.goto('/admin/projects'); await expect(note).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('starter-repositories.png') });
    await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('starter-repositories-phone.png') }); await page.setViewportSize({ width: 1440, height: 1000 });
    await note.getByRole('button', { name: 'Dismiss' }).click(); await expect(note).toHaveCount(0);
    expect((await (await request.get('/api/workspace')).json()).missingRemotes).toEqual([]);
    expect((await stat(join(folder, 'paper-boat', '.git'))).isDirectory()).toBe(true);
    expect((await (await request.get('/api/workspace')).json()).runs.some(run => run.title.includes('Paper Boat'))).toBe(false);
    await page.goto('/?new=kit');
    await expect(modal.getByLabel('In folder')).toHaveValue(folder.replace(homedir(), '~'));
    await modal.getByLabel('Name', { exact: true }).fill('Paper Boat');
    await modal.getByRole('button', { name: 'Create' }).click();
    await expect(modal.getByRole('alert')).toContainText('There is already a folder named paper-boat.');
  } finally {
    await request.post('/api/connectors', { data: { id: 'kit', enabled: false } });
    await request.post(`/api/projects/${like.id}/connectors`, { data: { codehost: { enabled: false }, kit: { enabled: false } } });
    const { projects } = await (await request.get('/api/workspace')).json();
    for (const project of projects.filter(item => item.name === 'Paper Boat')) await request.post(`/api/projects/${project.id}/connectors`, { data: { kit: { enabled: false }, codehost: { enabled: false } } });
    await rm(folder, { recursive: true, force: true });
  }
});

const kitOnShed = { id: 'kit', name: 'Starter Kit', on: true, state: 'ready', added: true, starter: 'New sketch' };

test('a starter another device has opens here, says when that device does not answer, and turns its switch on there', { tag: '@ui' }, async ({ page, request }) => {
  const servers = [{ ...shed, connections: [kitOnShed] }, { ...shed, origin: 'https://den.example.test', name: 'Den', access: ['run'], connections: [kitOnShed] }], place = '/there/shed.example.test/api', posted = [];
  await openDevices(page, request, { devices: clientDevices({ servers }) });
  const kit = { id: 'kit', connector: 'Starter Kit', label: 'New sketch', example: null, description: 'A small sketch.', action: 'start', actionLabel: 'Start sketches', permitted: false, folder: '~/sketches', turnsOn: [], host: null };
  let answers = false;
  await page.route(`${place}/workspace`, route => answers ? route.fulfill({ json: { starters: [kit] } }) : route.fulfill({ status: 502, json: { error: 'Could not reach shed.example.test.' } }));
  await page.route(`${place}/connectors`, route => { posted.push(route.request().postDataJSON()); kit.permitted = true; return route.fulfill({ json: {} }); });
  await page.goto('/');
  await page.getByRole('button', { name: 'New sketch on Shed' }).click();
  const modal = page.getByRole('dialog', { name: 'New sketch on Shed' });
  await expect(modal.getByText('Could not reach shed.example.test.')).toBeVisible();
  answers = true; await modal.getByRole('button', { name: 'Try again' }).click();
  await expect(modal.getByLabel('In folder on Shed')).toHaveValue('~/sketches');
  await modal.getByLabel('Name', { exact: true }).fill('Kite');
  await modal.getByRole('button', { name: 'Turn on' }).click();
  await expect(modal.getByRole('button', { name: 'Create' })).toBeEnabled();
  await expect(modal.getByLabel('Name', { exact: true })).toHaveValue('Kite');
  expect(posted).toEqual([{ id: 'kit', actions: { start: true } }]);
  await expect(page.getByRole('button', { name: /on Den/ })).toHaveCount(0);
});

test('a device that runs no chats for this computer offers its own screen, and says why', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.addInitScript(() => { window.open = url => { window.openedAddress = url; }; });
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, runs: 'off', connections: [kitOnShed] }] }) });
  await page.goto('/');
  await page.getByRole('button', { name: 'New sketch on Shed' }).click();
  const modal = page.getByRole('dialog', { name: 'New sketch on Shed' });
  await expect(modal.getByText('Shed does not run chats for this computer')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('only-there.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: testInfo.outputPath('only-there-phone.png') });
  await modal.getByRole('button', { name: 'Open Shed' }).click();
  await expect.poll(() => page.evaluate(() => window.openedAddress)).toContain('/pair?show=starter');
});

test('a note about a repository on a device that is off waits for it', { tag: '@ui' }, async ({ page, request }) => {
  const problem = { host: 'Code Host', connector: 'codehost', action: 'make', made: true, permitted: true, message: 'The first push did not go through.' };
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, online: false, connections: [] }], made: [{ id: 'made:b1', origin: shed.origin, name: 'Paper Boat', remote: null, problem }] }) });
  await page.goto('/?repository=made:b1');
  const note = page.locator('.notice', { hasText: 'Paper Boat on Shed is not in its private repository on Code Host yet' });
  await expect(note.getByRole('button', { name: 'Try again' })).toBeDisabled();
});

test('a starter on a device that is off stays listed and says why it cannot start', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, online: false, connections: [kitOnShed] }] }) });
  await page.goto('/');
  const entry = page.getByRole('button', { name: 'New sketch on Shed' });
  await expect(entry).toBeDisabled();
  await expect(entry).toHaveAttribute('title', 'Shed is offline');
});
