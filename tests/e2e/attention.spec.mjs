import { test, expect } from './fixtures.mjs';
import { clientDevices, ids, needsClone, openDevices, running } from './devices-state.mjs';

const refresh = page => page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
const iconText = page => page.evaluate(() => decodeURIComponent(document.querySelector('link[rel="icon"]').href).match(/<text[^>]*>([^<]*)/)?.[1] ?? '');

async function fakeNotices(page, answer) {
  await page.addInitScript(reply => {
    window.notices = [];
    window.Notification = class {
      static permission = 'default';
      static async requestPermission() { return this.permission = reply; }
      constructor(title, options) { Object.assign(this, { title, ...options }); window.notices.push(this); }
      close() { this.closed = true; }
    };
    document.hasFocus = () => false;
  }, answer);
}
const notices = page => page.evaluate(() => window.notices.map(({ title, body }) => ({ title, body })));
const turnOn = page => page.getByRole('button', { name: /^Notify when something needs you/ });

test('A chat that starts waiting is named in the tab and in a notification that opens it', { tag: '@ui' }, async ({ page, request }) => {
  await fakeNotices(page, 'granted');
  const { state } = await openDevices(page, request, { devices: clientDevices({ chats: [running] }) });
  state.preferences.values['attention.notify'] = 'on';
  await page.goto('/setup#notifications');
  await expect(turnOn(page)).toHaveAttribute('aria-pressed', 'false');
  await turnOn(page).click();
  await expect(turnOn(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await iconText(page)).toBe('');
  state.devices.chats = [running, needsClone];
  await refresh(page);
  await expect(page).toHaveTitle('Update the pricing page needs you · dispatch');
  expect(await iconText(page)).toBe('1');
  expect(await notices(page)).toEqual([expect.objectContaining({ title: 'Notifications are on' }), { title: 'dispatch needs you', body: 'Update the pricing page' }]);
  await page.evaluate(() => window.notices[1].onclick());
  await expect(page).toHaveURL(new RegExp(`/shared/${ids.clone}$`));
  state.devices.chats = [running];
  await refresh(page);
  await expect(page).toHaveTitle('dispatch · Local agent workspace');
  expect(await iconText(page)).toBe('');
});

test('A browser that blocks notifications says how to allow them', { tag: '@ui' }, async ({ page, request }) => {
  await fakeNotices(page, 'denied');
  await openDevices(page, request);
  await page.goto('/setup#notifications');
  await turnOn(page).click();
  await expect(page.getByRole('alert')).toContainText('Allow them in its site settings');
  await expect(turnOn(page)).toHaveAttribute('aria-pressed', 'false');
});

test('The tab icon flashes only in the background, and not with reduced motion', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ chats: [needsClone] }) });
  await page.goto('/');
  await expect(page).toHaveTitle(/needs you/);
  const ground = () => page.evaluate(() => decodeURIComponent(document.querySelector('link[rel="icon"]').href).match(/<rect[^>]*fill='([^']+)'/)[1]);
  const hide = hidden => page.evaluate(value => { Object.defineProperty(document, 'hidden', { configurable: true, value }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await page.waitForTimeout(1500);
  expect(await ground()).toBe('#e5484d');
  await hide(true);
  await expect.poll(ground, { intervals: [100] }).toBe('#fff');
  expect(await iconText(page)).toBe('1');
  await expect.poll(ground, { intervals: [100] }).toBe('#e5484d');
  await expect.poll(ground, { intervals: [100] }).toBe('#fff');
  await hide(false);
  expect(await ground()).toBe('#e5484d');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await hide(true);
  await page.waitForTimeout(1500);
  expect(await ground()).toBe('#e5484d');
});
