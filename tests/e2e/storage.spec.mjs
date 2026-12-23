import { test, expect } from './fixtures.mjs';

const turn = (request, actions, enabled = true) => request.post('/api/connectors', { data: { id: 'recorder', enabled, actions } });
const low = page => page.route('/api/storage/disk', route => route.fulfill({ json: { freeBytes: 2.1e9, totalBytes: 25e9, low: true } }));

test.afterEach(({ request }) => turn(request, { free: null }, false));

test('a connector’s storage is shown largest first and freed only after choosing, reading and confirming', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await turn(request, { free: false });
  await page.goto('/setup#storage');
  const panel = page.locator('#storage-recorder');
  await expect(panel.getByText('Field Recorder uses')).toBeVisible();
  await expect(panel.locator('.history-title>span')).toHaveText(['Harbour at night', 'Forest walk', 'Kitchen timer']);
  await expect(panel.getByRole('button', { name: 'Nothing to delete from Kitchen timer' })).toBeDisabled();
  await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath('storage.png') });
  await panel.getByRole('button', { name: 'Free up space from Harbour at night' }).click();
  const modal = page.getByRole('dialog', { name: 'Free up space from Harbour at night' }), remove = modal.getByRole('button', { name: /^Delete/ });
  await expect(remove).toBeDisabled();
  await modal.getByRole('radio', { name: /^Clips/ }).check();
  await expect(remove).toBeDisabled();
  await modal.getByRole('button', { name: 'Turn on' }).click();
  await expect(modal.getByText('Delete recordings is turned off')).toHaveCount(0);
  await expect(modal.getByRole('status')).toHaveText('This deletes “Clips” of Harbour at night, about 3.2 GB. It cannot be undone.');
  await page.screenshot({ path: testInfo.outputPath('storage-confirm.png') });
  await modal.getByRole('button', { name: 'Delete 3.2 GB' }).click();
  await expect(modal).toHaveCount(0);
  await expect(panel.getByText('Deleted “Clips” of Harbour at night, 3.2 GB.')).toBeVisible();
  await panel.getByRole('button', { name: 'Free up space from Forest walk' }).click();
  await expect(page.getByRole('radio', { name: /^Clips/ })).toBeDisabled();
  await expect(page.getByRole('dialog').getByText('It is recording now. Stop it first.').first()).toBeVisible();
});

test('a connector that cannot measure says why and leaves the rest of the page working', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await turn(request, {});
  await page.route('/api/storage/connectors/recorder', route => route.fulfill({ status: 409, json: { error: 'The recordings drive is not connected. Connect it, then try again.' } }));
  await page.goto('/setup#storage');
  await expect(page.getByText('The recordings drive is not connected.')).toBeVisible();
  await expect(page.getByText(/dispatch uses/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('storage-failure.png') });
  await page.unroute('/api/storage/connectors/recorder');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Field Recorder uses')).toBeVisible();
});

test('a nearly full disk is announced on both homes, leads to Storage and can wait a day', { tag: '@ui' }, async ({ page }, testInfo) => {
  await low(page);
  await page.goto('/');
  await expect(page.getByText('Only 2.1 GB free on this device')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('low-disk-web.png') });
  await page.route('/api/workspace', async route => {
    const state = await (await route.fetch()).json();
    await route.fulfill({ json: { ...state, desktop: true, board: { folders: [], items: {}, ...state.board }, sessions: [], activity: [], workflows: [], shared: {}, devices: undefined } });
  });
  await page.reload();
  await expect(page.locator('.home-center .disk-alert')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('low-disk-desktop.png') });
  await page.getByRole('button', { name: 'Free up space' }).click();
  await expect(page).toHaveURL(/\/setup#storage$/);
  await page.goto('/');
  await page.getByRole('button', { name: 'Remind me tomorrow' }).click();
  await expect(page.locator('.disk-alert')).toHaveCount(0);
});
