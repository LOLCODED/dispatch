import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, shedOrigin, visit } from './devices-state.mjs';

const news = ['Answers no longer jump while they are written', 'Run a command right inside the chat', 'Put a chat off until a time you pick'];
const at = (build, extra) => ({ managed: true, kind: 'app', build, name: `Preview ${build}`, channel: 'preview', phase: 'idle', problem: null, checkProblem: null, checkedAt: Date.now(), newer: null, ...extra });
const newer = { build: 412, name: 'Preview 412', news };
const devices = (self, there, extra = {}) => { const base = clientDevices({ servers: [{ ...shed, update: there, ...extra }] }); return { ...base, self: { ...base.self, update: self } }; };
const notice = page => page.getByRole('button', { name: /^dispatch Preview 412 is ready|^Updating|^Not updated/ });
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function open(page, request, value) {
  const opened = await openDevices(page, request, { devices: value });
  await page.route('/api/devices/update', route => { opened.calls.push(['/api/devices/update', route.request().postDataJSON()]); return route.fulfill({ json: {} }); });
  await page.route('/api/settings', route => { if (route.request().method() === 'POST') opened.calls.push(['/api/settings', route.request().postDataJSON()]); return route.fulfill({ json: {} }); });
  await page.goto('/');
  await expect(page.locator('.reveal')).toHaveCount(0);
  return opened;
}
const updates = calls => calls.filter(([path]) => path === '/api/devices/update').map(([, input]) => input);

for (const [size, viewport] of [['wide', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]])
  test(`Both devices are updated from the sidebar, and it says how far each one is (${size})`, { tag: '@ui' }, async ({ page, request }, info) => {
    await page.setViewportSize(viewport);
    const { state, calls } = await open(page, request, devices(at(410, { newer }), at(410))), shot = name => page.screenshot({ path: info.outputPath(`${name}-${size}.png`), animations: 'disabled' });
    await shot('notice');
    await notice(page).click();
    const window = page.getByRole('dialog', { name: 'dispatch Preview 412 is ready' });
    await expect(window).toContainText(news[0]);
    await expect(window.getByRole('listitem').filter({ hasText: 'Shed' })).toContainText('Preview 410 to 412');
    expect(await fits(page)).toBe(true);
    await shot('ready');
    await window.getByRole('button', { name: 'Update both' }).click();
    await expect.poll(() => updates(calls)).toEqual([{ action: 'start', origins: [shedOrigin], self: true }]);

    state.devices.updating = [{ origin: shedOrigin, state: 'working', progress: { phase: 'waiting', chats: 1 } }, { origin: null, state: 'next' }];
    const waiting = page.getByRole('dialog', { name: 'Waiting for one chat to finish' });
    await expect(waiting).toContainText('Finishing 1 chat');
    await shot('waiting');
    await waiting.getByRole('button', { name: 'Stop the chat' }).click();
    await expect.poll(() => updates(calls).at(-1)).toEqual({ action: 'start', origins: [shedOrigin], self: false, now: true });

    state.devices.updating[0].progress = { phase: 'switching', step: 'backup' };
    await expect(page.getByRole('dialog', { name: 'Updating Shed' })).toContainText('This computer goes last, because this window reopens.');
    await shot('updating');
  });

test('After it reopened, the window says once that everything is updated', { tag: '@ui' }, async ({ page, request }, info) => {
  const { calls } = await open(page, request, devices(at(412, { phase: 'done', at: 1, news }), at(412)));
  const window = page.getByRole('dialog', { name: 'Everything is on Preview 412' });
  await expect(window).toContainText(news[1]);
  await expect(window.getByText('Updated', { exact: true })).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('done.png') });
  await window.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => updates(calls).at(-1)).toEqual({ action: 'dismiss' });
  await page.reload();
  await expect(page.locator('.rail')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('A device that went back says so, and an agent can look into it', { tag: '@ui' }, async ({ page, request }, info) => {
  const { state } = await open(page, request, devices(at(410, { newer }), at(410)));
  state.devices.updating = [{ origin: shedOrigin, state: 'failed', wentBack: true, problem: 'It did not answer.' }];
  await notice(page).filter({ hasText: 'Not updated' }).click();
  const window = page.getByRole('dialog', { name: 'Shed went back to Preview 410' });
  await expect(window).toContainText('Nothing was lost.');
  await page.screenshot({ path: info.outputPath('failed.png') });
  await window.getByRole('button', { name: 'Ask an agent why' }).click();
  await expect(page.getByLabel('Request', { exact: true })).toHaveValue(/Shed.*It did not answer\./s);
});

for (const [size, viewport] of [['wide', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 1200 }]])
  test(`The Devices page shows each version and which ones to get (${size})`, { tag: '@ui' }, async ({ page, request }, info) => {
    await page.setViewportSize(viewport);
    const { state, calls } = await open(page, request, devices(at(410, { newer }), at(410)));
    await visit(page, '/setup/devices');
    await expect(page.getByRole('region', { name: 'Shed', exact: true })).toContainText('Preview 410 to 412');
    await expect(page.getByRole('region', { name: 'New version' }).getByRole('button', { name: 'Update both' })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ animations: 'disabled', path: info.outputPath(`devices-${size}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Stable' }).click();
    await expect.poll(() => calls).toContainEqual(['/api/settings', { key: 'devices.channel', value: 'stable' }]);
    state.devices.servers[0] = { ...state.devices.servers[0], online: false, updateLater: true };
    await expect(page.getByRole('region', { name: 'Shed', exact: true })).toContainText('When it’s back on');
  });

test('A device that is behind on its own is offered on the Devices page, not in the sidebar', { tag: '@ui' }, async ({ page, request }, info) => {
  const { calls } = await open(page, request, devices(at(412), at(410, { newer })));
  await visit(page, '/setup/devices');
  const banner = page.getByRole('region', { name: 'New version' });
  await expect(banner).toContainText('Shed can update to Preview 412');
  await expect(page.locator('.update-notice')).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: info.outputPath('other-behind.png') });
  await banner.getByRole('button', { name: 'Update', exact: true }).click();
  await expect.poll(() => updates(calls)).toContainEqual({ action: 'start', origins: [shedOrigin], self: false });
});

test('A copy that is updated with Git shows nothing about updates', { tag: '@ui' }, async ({ page, request }) => {
  await open(page, request, devices({ managed: false }, null));
  await expect(notice(page)).toHaveCount(0);
  await visit(page, '/setup/devices');
  await expect(page.getByRole('region', { name: 'Shed', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Versions' })).toHaveCount(0);
});
