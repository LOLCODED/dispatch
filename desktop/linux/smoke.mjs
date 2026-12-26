import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from '@playwright/test';
import { processAlive as alive } from '../../src/process-identity.mjs';
import { runningEndpoint } from './service.mjs';

const data = mkdtempSync(join(tmpdir(), 'dispatch-smoke-')), shots = process.argv[2];
const { DISPLAY: _x11, WAYLAND_DISPLAY: _wayland, ...hidden } = process.env;
// CI has a virtual display and no desktop session. There the tray menu is drawn by GTK, which crashes without a display.
const launch = process.env.CI ? { args: [], env: process.env } : { args: ['--ozone-platform=headless'], env: hidden };
const app = await _electron.launch({ args: [...launch.args, import.meta.dirname], env: { ...launch.env, DISPATCH_DESKTOP_DATA: data } });
const electronProcess = app.process(), services = new Set(), limitMs = 60000;
app.context().setDefaultTimeout(8000);

async function until(read, what) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await Promise.resolve().then(read).catch(() => null);
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}
const pages = async () => (await Promise.all(app.context().pages().map(async page => ({ page, panel: page.url().startsWith('file:'), visible: await page.evaluate(() => !document.hidden).catch(() => false) }))));
const workspace = name => until(async () => { for (const { page, panel } of await pages()) if (!panel && await page.getByRole('button', { name: `Switch profile · ${name}`, exact: true }).count()) return page; }, `the ${name} profile`);
const panel = () => until(async () => (await pages()).find(item => item.panel)?.page, 'the profile panel');
const panelClosed = () => until(async () => !(await pages()).some(item => item.panel), 'the panel to close');
const dismiss = button => button.click().catch(error => { if (!/closed/i.test(error.message)) throw error; });
const shot = async (page, name) => { if (shots) await until(() => page.screenshot({ path: join(shots, `${name}.png`) }), `the ${name} screenshot`); };
const windows = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map(window => ({ title: window.getTitle(), visible: window.isVisible() })));
const press = (keyCode, modifiers = ['control', 'shift']) => app.evaluate(({ BaseWindow }, input) => BaseWindow.getAllWindows()[0].contentView.children.at(-1).webContents.sendInputEvent({ type: 'keyDown', ...input }), { keyCode, modifiers });
const answerQuit = response => app.evaluate(({ dialog }, choice) => { globalThis.asked = []; dialog.showMessageBox = async options => { globalThis.asked.push(options.detail); return { response: choice }; }; }, response);
const service = directory => { const endpoint = runningEndpoint(directory); if (endpoint) services.add(endpoint.pid); return endpoint; };

async function switchProfiles(first) {
  await first.getByRole('button', { name: /Switch profile/ }).click();
  let dialog = await panel();
  await shot(dialog, 'panel');
  await dialog.getByRole('button', { name: 'New profile' }).click();
  await dialog.getByLabel('Profile name').fill('Personal');
  await dialog.getByRole('button', { name: 'Create' }).click();
  assert.match(await dialog.getByRole('alert').textContent(), /unique profile name/);
  await dialog.getByLabel('Profile name').fill('Work');
  await dismiss(dialog.getByRole('button', { name: 'Create' }));
  await panelClosed();
  const work = await workspace('Work'), catalog = JSON.parse(readFileSync(join(data, 'profiles.json'), 'utf8'));
  assert.ok(service(join(data, 'Profiles', catalog.profiles[1].id)), 'the new profile has its own service');
  await work.getByRole('button', { name: /Switch profile/ }).click();
  dialog = await panel();
  await dialog.getByRole('button', { name: 'Rename Work' }).click();
  await dialog.getByLabel('Profile name').fill('Client');
  await dismiss(dialog.getByRole('button', { name: 'Save' }));
  await panelClosed();
  await workspace('Client');
  assert.equal((await windows())[0].title, 'dispatch · Client');
}

async function offlineDevice() {
  await (await workspace('Client')).evaluate(() => window.dispatchShell.openDevice('https://127.0.0.1:49151', 'https://127.0.0.1:49151/pair#code=x', 'Away'));
  const dialog = await until(async () => { const page = await panel(); return await page.getByRole('heading', { name: 'Device unavailable' }).count() && page; }, 'the offline panel');
  await shot(dialog, 'offline');
  await dialog.getByRole('button', { name: 'Back to profiles' }).click();
  assert.equal(await dialog.locator('.profile-item').count(), 2, 'a device is not listed as a profile');
  await dismiss(dialog.getByRole('button', { name: 'Close' }));
  await until(async () => (await windows())[0].title === 'dispatch · Client', 'the last profile');
}

const askDelete = async (dialog, label) => { await dialog.getByRole('button', { name: 'Delete Client', exact: true }).click(); await dialog.getByText('Code in your own repositories').waitFor(); await shot(dialog, 'delete'); await dismiss(dialog.getByRole('button', { name: label })); };
const result = heading => until(async () => { const page = await panel(); return await page.getByRole('heading', { name: heading }).count() && page; }, heading);

// The trash of whoever runs this is left alone: its place is taken by a folder of the test.
async function deleteProfile() {
  const { id } = JSON.parse(readFileSync(join(data, 'profiles.json'), 'utf8')).profiles.find(profile => profile.name === 'Client'), directory = join(data, 'Profiles', id);
  await app.evaluate(({ shell }) => { globalThis.trashed = []; shell.trashItem = async () => { throw new Error('no trash here'); }; });
  await (await workspace('Client')).getByRole('button', { name: /Switch profile/ }).click();
  await askDelete(await panel(), 'Delete profile');
  const failed = await result('Client was not deleted');
  assert.ok(existsSync(join(directory, 'dispatch.sqlite')) || existsSync(directory), 'a failed delete keeps the data');
  await dismiss(failed.getByRole('button', { name: 'Close' }).last());
  await panelClosed();
  await app.evaluate(({ shell }, target) => { const { renameSync } = process.getBuiltinModule('node:fs'); shell.trashItem = async path => { globalThis.trashed.push(path); renameSync(path, target); }; }, join(data, 'Browser', 'trashed'));
  await (await workspace('Personal')).getByRole('button', { name: /Switch profile/ }).click();
  await askDelete(await panel(), 'Delete profile');
  const done = await result('Profile deleted');
  assert.match(await done.getByRole('status').textContent(), /Client was moved to the trash/);
  await shot(done, 'deleted');
  await dismiss(done.getByRole('button', { name: 'Done' }));
  await panelClosed();
  assert.deepEqual(await app.evaluate(() => globalThis.trashed), [directory]);
  assert.equal(existsSync(directory), false);
  await until(async () => (await windows())[0].title === 'dispatch · Personal', 'the first profile');
}

async function terminal(page) {
  await page.goto(new URL('/sessions?new=1', page.url()).href);
  await page.getByRole('button', { name: 'Shell', exact: true }).click();
  const screen = page.getByRole('application', { name: 'shell terminal' });
  await screen.click();
  await page.keyboard.type('echo $((6*7))dispatch');
  await page.keyboard.press('Enter');
  await until(async () => (await screen.textContent()).includes('42dispatch'), 'the terminal output');
  await shot(page, 'terminal');
}

// The menu itself is drawn by the system, so its items are recorded and pressed instead.
async function rightClick(page) {
  await app.evaluate(({ Menu, clipboard }) => {
    clipboard.writeText('echo pasted$((40+2))');
    globalThis.menus = []; globalThis.buildMenu = Menu.buildFromTemplate;
    Menu.buildFromTemplate = items => { globalThis.menus.push(items); return { popup: () => {} }; };
  });
  const screen = page.getByRole('application', { name: 'shell terminal' });
  await screen.click({ button: 'right' });
  assert.deepEqual(await until(() => app.evaluate(() => globalThis.menus[0]?.map(item => item.label)), 'the right-click menu'), ['Copy', 'Paste']);
  await app.evaluate(() => globalThis.menus[0][1].click());
  await until(async () => (await screen.textContent()).includes('echo pasted'), 'the pasted command');
  await page.keyboard.press('Enter');
  await until(async () => (await screen.textContent()).includes('pasted42'), 'the pasted command to run');
  await app.evaluate(({ Menu }) => { Menu.buildFromTemplate = globalThis.buildMenu; });
}

async function popOut(page) {
  const tab = page.locator('.session-tab button').first(), { height } = await page.evaluate(() => ({ height: innerHeight }));
  await tab.hover();
  await page.mouse.down();
  await page.mouse.move(400, 300, { steps: 5 });
  await page.mouse.move(400, height + 80, { steps: 5 });
  await shot(page, 'tab-dragged-out');
  await page.mouse.up();
  const popped = await until(async () => (await pages()).find(item => item.page.url().includes('/sessions?tabs='))?.page, 'the tab in its own window');
  await until(async () => (await popped.getByRole('application', { name: 'shell terminal' }).textContent()).includes('42dispatch'), 'the terminal in its own window');
  await page.getByRole('button', { name: 'Bring back 1 tab' }).waitFor();
  await shot(popped, 'tab-popped-out');
  await dismiss(popped.getByRole('button', { name: 'Put back in the main window' }));
  await until(async () => (await windows()).length === 1, 'the tab to return');
  await page.getByRole('application', { name: 'shell terminal' }).waitFor();
}

async function links(page) {
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async address => { globalThis.opened.push(address); }; });
  const click = href => page.evaluate(address => { const link = Object.assign(document.createElement('a'), { href: address, target: '_blank' }); document.body.append(link); link.click(); link.remove(); }, href);
  await click('https://example.test/docs');
  await click('file:///etc/hostname');
  await until(async () => (await app.evaluate(() => globalThis.opened)).length === 1, 'the external link');
  assert.deepEqual(await app.evaluate(() => globalThis.opened), ['https://example.test/docs']);
  await click('/sessions');
  await until(async () => (await windows()).length === 2, 'the detached window');
  await until(() => app.evaluate(({ BaseWindow }) => {
    const detached = BaseWindow.getAllWindows().find(window => window.contentView.children[0].webContents.getURL().endsWith('/sessions'));
    detached?.close();
    return Boolean(detached);
  }), 'the detached page');
  await until(async () => (await windows()).length === 1, 'the detached window to close');
  await click('/sessions?id=none&panel=terminal');
  await until(async () => (await windows()).length === 2, 'the popped out terminal');
  await until(() => app.evaluate(({ BaseWindow }) => {
    const popped = BaseWindow.getAllWindows().map(window => window.contentView.children[0]?.webContents).find(contents => contents?.getURL().includes('panel=terminal'));
    return Boolean(popped) && !popped.isLoading() && popped.executeJavaScript('window.close()', true).then(() => true, () => true);
  }), 'the popped out page');
  await until(async () => (await windows()).length === 1, 'the popped out window to close itself');
}

// A session without a notification service blocks the real call, so it is recorded instead.
async function attention(page) {
  await app.evaluate(({ app: electron, Notification }) => {
    globalThis.badges = []; globalThis.notices = [];
    electron.setBadgeCount = count => globalThis.badges.push(count);
    Notification.prototype.show = function show() { globalThis.notices.push(this.body); };
  });
  // Some desktops still report focus for a moment after a window is hidden.
  await app.evaluate(({ BaseWindow }) => { const [window] = BaseWindow.getAllWindows(); window.isFocused = () => true; window.hide(); });
  await page.evaluate(() => window.dispatchShell.attention({ decisions: 3, alert: 'Fix sign in' }));
  await until(async () => (await app.evaluate(() => globalThis.badges)).includes(3), 'the needs-you count');
  assert.deepEqual(await app.evaluate(() => globalThis.notices), ['Fix sign in']);
  await app.evaluate(({ BaseWindow }) => { const [window] = BaseWindow.getAllWindows(); delete window.isFocused; window.show(); });
}

async function closeToTray() {
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].close());
  await until(async () => (await windows()).every(window => !window.visible), 'the window to hide');
  assert.ok(alive(service(data).pid), 'work continues with the window closed');
  await app.evaluate(({ app: electron }) => { electron.emit('second-instance'); });
  await until(async () => (await windows())[0].visible, 'the window to return');
}

async function quit() {
  await answerQuit(0);
  await press('Q');
  assert.match(await until(() => app.evaluate(() => globalThis.asked[0]), 'the quit question'), /end 1 live terminal/);
  assert.ok(alive(service(data).pid), 'keep running leaves the service up');
  await answerQuit(1);
  const closed = app.waitForEvent('close');
  await press('Q').catch(() => {});
  await closed;
  assert.deepEqual([...services].filter(alive), [], 'quitting stops every local service');
}

// A new install asks one question before anything else.
async function start() {
  const asked = await until(async () => { for (const { page, panel: isPanel } of await pages()) if (!isPanel && await page.getByRole('button', { name: /No, start here/ }).count()) return page; }, 'the first question');
  await shot(asked, 'welcome');
  await asked.getByRole('button', { name: /No, start here/ }).click();
  await asked.getByLabel('Profile', { exact: true }).fill('Personal');
  await asked.getByRole('button', { name: 'Continue' }).click();
  await asked.getByRole('heading', { name: 'Which agents should run here?' }).waitFor();
  await asked.getByRole('button', { name: 'Skip setup' }).click();
  const first = await workspace('Personal');
  assert.ok(service(data), 'the local service is running');
  await shot(first, 'home');
  assert.equal(await first.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await first.locator('.rail kbd').first().textContent(), 'Ctrl K');
  return first;
}

async function smoke() {
  const first = await start();
  for (const step of [switchProfiles, offlineDevice, deleteProfile, links, attention, terminal, rightClick, popOut, closeToTray, quit]) {
    const began = Date.now();
    await step(first);
    console.log(`${step.name}: ${Date.now() - began} ms`);
  }
}

const deadline = delay(limitMs, null, { ref: false }).then(() => { throw new Error(`The smoke did not finish in ${limitMs / 1000} s.`); });
try {
  await Promise.race([smoke(), deadline]);
  console.log('Linux app smoke passed.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  electronProcess.kill('SIGKILL');
  for (const pid of services) if (alive(pid)) process.kill(pid);
  await delay(500);
  rmSync(data, { recursive: true, force: true });
}
process.exit();
