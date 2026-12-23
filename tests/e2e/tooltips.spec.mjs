import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';
import { openDevices, clientDevices, sharedProfile, visit } from './devices-state.mjs';
import { serveLibrary } from './library-state.mjs';

const source = readFileSync(new URL('../../web/lib/tooltip.mjs', import.meta.url), 'utf8').replaceAll('export ', '');
const nameless = page => page.evaluate(`(() => { ${source}; return namelessIcons(document); })()`);
const screens = ['/', '/library', '/chats', '/workflows', '/sessions', '/setup', '/setup/integrations', '/setup/devices', '/setup/profiles', '/setup/keyboard', '/brain', '/admin', '/admin/projects', '/admin/projects/new'];

test('@ui every button that shows only an icon has a name on every screen', async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
  await serveLibrary(page);
  const found = {};
  for (const path of screens) {
    await visit(page, path); await page.waitForTimeout(400);
    const missing = await nameless(page);
    if (missing.length) found[path] = missing;
  }
  expect(found).toEqual({});
});

test('@ui a tooltip shows once, on hover and on keyboard focus, and leaves the title as it was', async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
  await serveLibrary(page);
  await visit(page, '/library');
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' }), tooltip = page.getByRole('tooltip');
  await collapse.hover();
  await expect(tooltip).toHaveText('Collapse sidebar');
  await collapse.click();
  await expect(tooltip).toHaveCount(0);
  const workflows = page.getByRole('link', { name: 'Workflows' });
  await workflows.hover();
  await expect(tooltip).toHaveText('Workflows');
  await page.mouse.move(700, 700);
  await expect(tooltip).toHaveCount(0);
  await expect(workflows).toHaveAttribute('title', 'Workflows');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(tooltip).toHaveCount(1);
});
