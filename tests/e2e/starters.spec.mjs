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
    await expect(modal.getByText('Paper Boat is ready, but its repository is not')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('starter-remote-failed.png') });
    await modal.getByRole('button', { name: 'Open its chat' }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByPlaceholder(/./).first()).toHaveValue(/Start Paper Boat\. Folds itself/);
    await expect(page.locator('.choice-note', { hasText: 'Paper Boat' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('starter-chat.png') });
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

test('a starter another device has is offered here and opens that device', { tag: '@ui' }, async ({ page, request }) => {
  await page.addInitScript(() => { window.open = url => { window.openedAddress = url; }; });
  const kit = { id: 'kit', name: 'Starter Kit', on: true, state: 'ready', added: true, starter: 'New sketch' }, servers = [{ ...shed, connections: [kit] }, { ...shed, origin: 'https://den.example.test', name: 'Den', access: ['run'], connections: [kit] }];
  await openDevices(page, request, { devices: clientDevices({ servers }) });
  await page.goto('/');
  await page.getByRole('button', { name: 'New sketch on Shed' }).click();
  await expect.poll(() => page.evaluate(() => window.openedAddress)).toContain('/pair?show=starter');
  await expect(page.getByRole('button', { name: /on Den/ })).toHaveCount(0);
});

test('a starter on a device that is off stays listed and says why it cannot start', { tag: '@ui' }, async ({ page, request }) => {
  const kit = { id: 'kit', name: 'Starter Kit', on: true, state: 'ready', added: true, starter: 'New sketch' };
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, online: false, connections: [kit] }] }) });
  await page.goto('/');
  const entry = page.getByRole('button', { name: 'New sketch on Shed' });
  await expect(entry).toBeDisabled();
  await expect(entry).toHaveAttribute('title', 'Shed is offline');
});
