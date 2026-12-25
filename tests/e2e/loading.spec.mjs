import { test, expect } from './fixtures.mjs';
import { serveLibrary } from './library-state.mjs';
import { openDevices, clientDevices, sharedProfile, visit } from './devices-state.mjs';

const screens = [
  { path: '/', label: 'Opening dispatch', waitsFor: '**/api/workspace' },
  { path: '/setup', label: 'Opening dispatch', waitsFor: '**/api/workspace' },
  { path: '/library', label: 'Looking at your Library', waitsFor: '**/api/library' },
  { path: '/brain', label: 'Remembering', waitsFor: '**/api/brain', early: 'Nothing remembered yet' },
  { path: '/admin', label: 'Adding up your runs', waitsFor: '**/api/analytics' },
  { path: '/setup#storage', label: 'Measuring', waitsFor: '**/api/storage', early: 'No tasks yet.' },
  { path: '/setup/integrations', label: 'Checking', waitsFor: '**/api/connections' },
];

async function holdBack(page, pattern) {
  let release; const released = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => { await released; await route.fallback(); });
  return release;
}

for (const { path, label, waitsFor, early } of screens) {
  test(`@ui ${path} shows a placeholder until ${waitsFor.slice(3)} answers`, async ({ page, request }, testInfo) => {
    await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
    await serveLibrary(page);
    const release = await holdBack(page, waitsFor);
    await (path === '/library' ? visit(page, path) : page.goto(path));
    const placeholder = page.getByRole('status', { name: label, exact: true }).first();
    await expect(placeholder).toBeVisible();
    expect((await placeholder.boundingBox()).height).toBeGreaterThan(8);
    if (early) await expect(page.getByText(early)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('loading.png') });
    release();
    await expect(page.getByRole('status', { name: label, exact: true })).toHaveCount(0);
  });
}

test('@ui a failed answer ends the placeholder and says so', async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
  await page.route('**/api/brain', route => route.fulfill({ status: 500, json: { error: 'The memory could not be read.' } }));
  await visit(page, '/brain');
  await expect(page.getByText('The memory could not be read.')).toBeVisible();
  await expect(page.locator('.skeleton')).toHaveCount(0);
});

test('@ui the Library title stays where it is when the Library arrives', async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
  await serveLibrary(page);
  const release = await holdBack(page, '**/api/library'), title = page.getByRole('heading', { level: 1 });
  await visit(page, '/library');
  await expect(page.getByRole('status', { name: 'Looking at your Library' })).toBeVisible();
  const before = await title.boundingBox();
  release();
  await expect(page.getByRole('textbox', { name: 'Find in your Library' }).or(page.getByRole('searchbox', { name: 'Find in your Library' }))).toBeVisible();
  const after = await title.boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1); expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
});
