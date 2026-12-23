import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, sharedProfile, visit } from './devices-state.mjs';
import { library, plugins, serveLibrary } from './library-state.mjs';

async function openLibrary(page, request, data) {
  const { calls } = await openDevices(page, request, { devices: clientDevices(), shared: sharedProfile });
  await serveLibrary(page, { data, calls });
  await visit(page, '/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  return calls;
}
const row = (page, name) => page.getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`), exact: false }) }).first();

test('@ui the Library shows what needs someone and the latest repositories, and a search finds the rest', async ({ page, request }) => {
  await openLibrary(page, request);
  await expect(page.getByRole('region', { name: 'Needs you' }).getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Recent' }).getByRole('listitem')).toHaveCount(8);
  await page.getByRole('button', { name: 'Search 229 more' }).click();
  await page.keyboard.type('service-231');
  await expect(page.getByRole('region', { name: 'Found' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('searchbox').fill('no such thing');
  await expect(page.getByText('Nothing called “no such thing”.')).toBeVisible();
});

test('@ui a repository is brought here, pushed and set up from its row', async ({ page, request }) => {
  const calls = await openLibrary(page, request);
  await page.getByRole('button', { name: 'Push', exact: true }).click();
  await expect(page.getByText('3 changes to push')).toHaveCount(0);
  await row(page, 'billing').hover();
  await page.getByRole('button', { name: 'Bring billing to this computer' }).click();
  await expect(page.getByRole('img', { name: /Copying to this computer\. Downloading 62%/ })).toBeVisible();
  await page.getByRole('button', { name: 'web', exact: true }).click();
  const card = page.getByRole('dialog', { name: 'web' });
  await card.getByRole('button', { name: 'Push to main' }).click();
  await expect(card.getByRole('button', { name: 'Push to main' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Home PC' }).click({ force: true });
  await card.getByRole('button', { name: 'This computer' }).click();
  await expect(page.getByText('Its folder is still in ~/code/web.')).toBeVisible();
  expect(calls.filter(([path]) => path === '/api/library').map(([, input]) => input.action)).toEqual(['push', 'bring', 'change', 'remove']);
});

test('@ui commands are read before they are allowed, and a repository without an address asks before one is made', async ({ page, request }) => {
  const calls = await openLibrary(page, request);
  await page.getByRole('button', { name: 'Look' }).click();
  await expect(page.getByText('npm test')).toBeVisible();
  await page.getByRole('button', { name: 'Allow here' }).click();
  await expect(page.getByRole('button', { name: 'Look' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Put on Shed' }).click();
  await expect(page.getByText(/make a private repository for it on Forge/)).toBeVisible();
  expect(calls.filter(([path]) => path === '/api/library')).toHaveLength(1);
  await page.getByRole('button', { name: 'Create it and continue' }).click();
  expect(calls.at(-1)[1]).toEqual({ action: 'send', id: 'repo-3', create: true });
});

test('@ui a phone shows the Library without sideways scrolling', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page, request);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('@ui a repository is picked from a code host or pasted, and goes to the server', async ({ page, request }) => {
  const calls = await openLibrary(page, request), box = page.getByRole('dialog', { name: 'Add to your Library' }), open = () => page.getByRole('button', { name: 'Add to your Library' }).click();
  await open();
  await expect(box.getByRole('listitem')).toHaveCount(8);
  await expect(box.getByRole('button', { name: /billing/ })).toHaveCount(0);
  await box.getByRole('searchbox').fill('billing');
  await expect(box.getByRole('button', { name: /billing/ })).toBeDisabled();
  await box.getByRole('searchbox').fill('mobile');
  await box.getByRole('button', { name: /mobile-app/ }).click();
  await expect(page.getByRole('img', { name: 'Copying to Shed. Downloading 40%' })).toBeVisible();
  await open(); await box.getByRole('searchbox').fill('git@example.com:team/pasted.git');
  await box.getByRole('button', { name: 'Add this address to Shed' }).click();
  await expect.poll(() => calls.filter(([, input]) => input.action === 'add').map(([, input]) => input.address)).toEqual(['https://example.com/team/mobile-app.git', 'git@example.com:team/pasted.git']);
});

test('@ui plugins share the list, update with one press and ask before they run on another device', async ({ page, request }) => {
  const calls = await openLibrary(page, request, { ...library, items: [...plugins, ...library.items] });
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByText('New version')).toHaveCount(0);
  await page.getByRole('button', { name: 'Plugins, 3' }).click();
  await expect(page.getByRole('region', { name: 'Plugins' }).getByRole('listitem')).toHaveCount(3);
  await row(page, 'Calendar').hover();
  await page.getByRole('button', { name: 'Bring Calendar to this computer' }).click();
  await page.getByRole('dialog', { name: 'Calendar' }).getByRole('button', { name: 'Allow here' }).click();
  await page.keyboard.press('Escape');
  const box = page.getByRole('dialog', { name: 'Add to your Library' });
  await page.getByRole('button', { name: 'Add to your Library' }).click();
  await box.getByRole('button', { name: 'Plugin' }).click();
  await box.getByRole('searchbox').fill('sms');
  await box.getByRole('button', { name: /sms-gateway/ }).click();
  await expect(box).toContainText('sms-gateway will run on Shed with your permissions');
  await box.getByRole('button', { name: 'Add it' }).click();
  await expect.poll(() => calls.filter(([path]) => path === '/api/library').map(([, { action, kind, allow }]) => [action, kind, allow])).toEqual([['update', 'plugin', undefined], ['bring', 'plugin', true], ['add', 'plugin', true]]);
});
