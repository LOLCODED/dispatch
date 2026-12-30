import { test, expect } from './fixtures.mjs';
import { asking, joiningDone, joiningWait, onPc, openConnect, pcOn, phoneAsking, server, shedSelf } from './connect-state.mjs';
import { changedTurn, clientDevices, ids, needsClone, offlineShed, openDevices, running, sharedProfile, shed, shedOrigin, visit, waiting } from './devices-state.mjs';

const composer = page => page.locator('.desk-compose');
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('With only this computer there is no device to choose', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ servers: [], chats: [] }), shared: { state: 'local' } });
  await page.goto('/');
  await expect(page.getByLabel('Request', { exact: true })).toBeVisible();
  await expect(page.locator('.device-picker')).toHaveCount(0);
});

test('A device with every agent signed in names them in one flowing line', { tag: '@ui' }, async ({ page, request }) => {
  const names = ['Claude Code', 'Codex', 'OpenCode', 'pi'], providers = ['claude', 'codex', 'opencode', 'pi'].map((id, index) => ({ id, name: names[index], ready: true }));
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, providers }] }) });
  await visit(page, '/');
  await page.locator('.device-picker').click();
  const detail = page.getByRole('menuitem', { name: /Shed/ }).locator('small');
  for (const name of names) await expect(detail).toContainText(name);
  await shoot(page, 'device-menu-every-agent');
  const lines = await detail.evaluate(node => node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight));
  expect(lines).toBeLessThan(2.6);
});

test('A long device name shortens before the buttons of the message box leave their row', { tag: '@ui' }, async ({ page, request }) => {
  const long = 'Colbys-MacBook-Pro-in-the-studio.local', devices = clientDevices({ chats: [] });
  const { state } = await openDevices(page, request, { devices: { ...devices, server: { name: long, origin: 'https://macbook.example.test' } } });
  const run = { id: 'c0de', input: 'Compare the reports', title: 'Compare the reports', summary: 'Both passed.', createdAt: new Date().toISOString(), mode: 'live', kind: 'answer', status: 'ready', provider: 'codex', access: 'full', nextAccess: 'full', conversational: true, project: { name: 'Workspace' }, sessionId: 's1', director: true, events: [], interactions: [], checks: [], artifacts: [] };
  state.runs = [run];
  await page.route('/api/runs/c0de/events', route => route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(run)}\n\n` }));
  await page.route('/api/runs/c0de/history', route => route.fulfill({ json: [] }));
  await visit(page, '/chat/c0de');
  const box = page.locator('.run-composer'), middle = async locator => { const { y, height } = await locator.boundingBox(); return y + height / 2; };
  const afk = box.locator('.afk-toggle'), send = box.getByRole('button', { name: 'Continue', exact: true });
  await expect(box.locator('.device-picker')).toContainText(long);
  for (const width of [1440, 1000, 800, 700, 600, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await shoot(page, `message-box-${width}`);
    await expect.poll(async () => Math.abs(await middle(afk) - await middle(send)), `at ${width}px`).toBeLessThan(3);
    await expect.poll(() => box.evaluate(node => node.scrollWidth - node.clientWidth), `nothing sticks out at ${width}px`).toBeLessThanOrEqual(0);
  }
});

for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]])
  test(`A chat is sent to a server from the composer, after saying what leaves (${size})`, { tag: '@ui' }, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { calls } = await openDevices(page, request, { shared: { state: 'local' } });
    await page.goto('/');
    await page.getByRole('button', { name: /^Runs on This computer/ }).click();
    await expect(page.getByRole('menuitem', { name: /Shed/ })).toContainText('Claude · personal');
    await page.getByRole('menuitem', { name: /Shed/ }).click();
    await expect(composer(page)).toContainText('Only this chat is sent to Shed.');
    expect(await fits(page)).toBe(true);
    await page.getByLabel('Request', { exact: true }).fill('Move invoice emails to the queue');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/shared/${ids.fresh}$`));
    expect(calls[0]).toMatchObject(['/api/devices/chats', { origin: shedOrigin, input: 'Move invoice emails to the queue', kind: 'auto', projectId: 'auto' }]);
    await expect(page.getByRole('main')).toContainText('Running the billing tests');
    await page.getByRole('button', { name: 'Stop on Shed' }).click();
    await expect.poll(() => calls.at(-1)).toEqual([`/api/devices/chats/${ids.fresh}`, { action: 'stop' }]);
    expect(await fits(page)).toBe(true);
  });

test('Each device keeps the model picked last for it', { tag: '@ui' }, async ({ page, request }) => {
  const { state } = await openDevices(page, request, { shared: { state: 'local' } }), saved = [];
  const local = ['sol', 'luna'].map(model => ({ provider: 'codex', model, displayName: model, supportedReasoningEfforts: [] }));
  state.modelCatalog = { models: local, allModels: local };
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); if (key.startsWith('composer.')) saved.push([key, value]); state.preferences.values[key] = value; state.preferences.unset = state.preferences.unset.filter(item => item !== key); return route.fulfill({ json: {} }); });
  await page.goto('/');
  const model = page.getByLabel('Model', { exact: true }), runOn = async (from, to) => { await page.getByRole('button', { name: new RegExp(`^Runs on ${from}`) }).click(); await page.getByRole('menuitem', { name: new RegExp(to) }).click(); };
  const pick = async name => { await model.click(); await page.getByRole('option', { name }).click(); await page.keyboard.press('Escape'); };
  await pick(/luna/); await runOn('This computer', 'Shed');
  await expect(model).not.toContainText('luna'); await pick(/Opus/); await expect(model).toContainText('Opus');
  await runOn('Shed', 'This computer'); await expect(model).toContainText('luna');
  await page.reload(); await expect(model).toContainText('luna');
  await runOn('This computer', 'Shed'); await expect(model).toContainText('Opus');
  expect(saved.map(([key]) => key)).toEqual(['composer.model', 'composer.deviceModels']); expect(saved[1][1][shedOrigin]).toMatchObject({ provider: 'claude', model: 'opus' });
});

test('A chat for a server that is off waits in view, and can move here or be cancelled', { tag: '@ui' }, async ({ page, request }) => {
  const { state, calls } = await openDevices(page, request, { devices: clientDevices({ servers: [offlineShed], chats: [waiting] }) });
  await visit(page, `/shared/${ids.waiting}`);
  const notice = page.getByRole('main').getByRole('status').filter({ hasText: 'Waiting for Shed.' });
  await expect(notice).toContainText('Last seen 3 hours ago');
  await notice.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => calls.at(-1)?.[1]).toEqual({ action: 'cancel' });
  state.devices.chats[0].uncertain = true;
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByRole('main')).toContainText('It never runs twice');
  await expect(page.getByRole('button', { name: 'Run on this computer' })).toHaveCount(0);
});

test('A repository the server does not have is offered to clone there', { tag: '@ui' }, async ({ page, request }) => {
  const { calls } = await openDevices(page, request, { devices: clientDevices({ chats: [needsClone] }) });
  await visit(page, `/shared/${ids.clone}`);
  await expect(page.getByRole('main')).toContainText('web is not on Shed yet.');
  await page.getByRole('button', { name: 'Clone it there' }).click();
  await expect.poll(() => calls.at(-1)?.[1]).toEqual({ action: 'clone' });
});

test('One approval covers profiles and running chats, and a browser says it gets everything', { tag: '@ui' }, async ({ page, request }) => {
  const { state: shown, calls } = await openConnect(page, request, { self: shedSelf, server: { name: 'Shed', origin: shedOrigin }, servers: [], chats: [], asks: [asking] });
  await page.goto('/');
  await expect(page.locator('.join-requests')).toContainText('835');
  await page.getByRole('button', { name: 'Review' }).click();
  const modal = page.getByRole('dialog', { name: 'Approve Home PC?' });
  await expect(modal.getByLabel('Matching number')).toHaveText('835');
  await expect(modal.getByRole('switch', { name: 'Manage this device' })).not.toBeChecked();
  await modal.getByRole('switch', { name: 'Open Side projects' }).click();
  const sent = page.waitForRequest('**/api/devices/manage');
  await modal.getByRole('button', { name: 'Approve' }).click();
  expect((await sent).postDataJSON()).toEqual({ action: 'approve', id: 'ask-pc', access: ['p-home', 'run'] });
  shown.devices.asks = [phoneAsking];
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.getByRole('dialog')).toContainText('A browser gets full access');
  expect(calls).toEqual([]);
});

for (const [size, viewport] of [['wide', { width: 1280, height: 860 }], ['phone', { width: 390, height: 820 }]]) test(`A connection asked for in a chat shows its own number, and is approved with reading only (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport);
  const { state: shown, calls } = await openConnect(page, request, { joining: { ...joiningWait, wants: ['read'] } });
  await visit(page, '/');
  await expect(page.locator('.join-requests')).toContainText('Approve this on Shed.'); await expect(page.locator('.join-requests')).toContainText('835');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`asking-${size}.png`) });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/joining', { action: 'cancel' }]);
  shown.devices.joining = null; shown.devices.asks = [{ ...asking, wants: ['read'] }];
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.locator('.join-requests')).toContainText('Home PC asks to read the chats on Home PC.');
  await page.getByRole('button', { name: 'Review' }).click();
  const modal = page.getByRole('dialog', { name: 'Approve Home PC?' }), sent = page.waitForRequest('**/api/devices/manage');
  await expect(modal.getByRole('switch', { checked: true })).toHaveCount(1); await expect(modal.getByRole('switch', { name: 'Read chats' })).toBeChecked();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`approve-${size}.png`) });
  await modal.getByRole('button', { name: 'Approve' }).click();
  expect((await sent).postDataJSON()).toEqual({ action: 'approve', id: 'ask-pc', access: ['read'] });
});

for (const [size, viewport] of [['wide', { width: 1280, height: 860 }], ['phone', { width: 390, height: 820 }]]) test(`A closed device opens from a card, with the command only where Tailscale needs it (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport);
  const call = { id: 'call-1', name: 'Work laptop', wants: ['read'], expires: Date.now() + 300_000 }, { state: shown } = await openConnect(page, request, { servers: [{ ...server, calls: [call] }] }), sent = [];
  const replies = [{ open: false, command: 'sudo tailscale serve --bg http://127.0.0.1:4318', problem: 'x' }, { open: false, command: 'x', link: 'https://login.tailscale.com/f/serve?node=abc' }, { state: 'open' }];
  await page.route('/api/devices/call', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: replies.shift() }); });
  await visit(page, '/');
  const card = page.locator('.join-requests');
  await expect(card).toContainText('Work laptop asks to connect to Home PC.'); await expect(card).toContainText('Shed passed this on.');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`call-${size}.png`) });
  await card.getByRole('button', { name: 'Open Home PC' }).click();
  await expect(card.locator('pre')).toHaveText('sudo tailscale serve --bg http://127.0.0.1:4318');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`call-command-${size}.png`) });
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('link', { name: 'this Tailscale page' })).toHaveAttribute('href', /^https:\/\/login\.tailscale\.com\//);
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toHaveCount(0);
  expect(sent).toEqual(Array(3).fill({ origin: shedOrigin, id: 'call-1', action: 'open' }));
  shown.devices.servers = [{ ...server, calls: [{ ...call, id: 'call-2' }] }]; replies.push({ state: 'declined' });
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(card).toHaveCount(0); expect(sent.at(-1).action).toBe('decline');
});

test('Connecting can be set up in a chat, and nothing is sent before the owner sends it', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { calls } = await openConnect(page, request);
  await visit(page, '/setup/devices');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('devices-page.png') });
  await page.getByRole('button', { name: 'Connect in a chat' }).click();
  await expect(page.getByText('Connect this computer to my other device, so I can ask here how its chats are going.')).toBeVisible();
  expect(calls.filter(([path]) => path.includes('messages'))).toEqual([]);
});

test('An answered request leaves at once', { tag: '@ui' }, async ({ page, request }) => {
  await openConnect(page, request, { self: shedSelf, server: { name: 'Shed', origin: shedOrigin }, servers: [], chats: [], asks: [asking] });
  await page.goto('/');
  const sent = page.waitForRequest('**/api/devices/manage');
  await page.getByRole('button', { name: 'Decline' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ action: 'decline', id: asking.id });
  await expect(page.locator('.join-requests')).toHaveCount(0, { timeout: 500 });
});

test('A code or a whole link works from the waiting screen', { tag: '@ui' }, async ({ page, request }) => {
  const { state: shown, calls } = await openConnect(page, request, { servers: [], chats: [], profiles: [onPc] });
  shown.devices.joining = { state: 'waiting', origin: shedOrigin, device: 'Shed', name: 'Home PC', number: '835', unattended: true };
  await visit(page, '/setup/devices');
  await page.getByRole('button', { name: 'Connect a device' }).click();
  const modal = page.getByRole('dialog', { name: 'Connect to Shed' });
  await expect(modal).toContainText('nobody could approve this');
  await modal.getByLabel('One-time code').fill(`${shedOrigin}/pair#code=example-code`);
  await modal.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect.poll(() => calls.find(([path]) => path === '/api/devices/join')?.[1]).toEqual({ origin: shedOrigin, code: 'example-code' });
});

test('Connecting picks a found device, shows a number, then offers its profiles', { tag: '@ui' }, async ({ page, request }) => {
  const { state: shown, calls } = await openConnect(page, request, { servers: [], chats: [], profiles: [onPc] });
  await visit(page, '/setup/devices');
  await page.getByRole('button', { name: 'Connect a device' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Shed/ }).click();
  const modal = page.getByRole('dialog', { name: 'Approve on Shed' });
  await expect(modal.getByLabel('Matching number')).toHaveText('835');
  expect(calls.find(([path]) => path === '/api/devices/join')[1]).toEqual({ origin: shedOrigin });
  shown.devices.joining = joiningDone;
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  const done = page.getByRole('dialog', { name: 'Connected to Shed' });
  await expect(done).toContainText('Side projects');
  await done.getByRole('button', { name: 'Open', exact: true }).first().click();
  await expect.poll(() => calls.find(([path]) => path === '/api/devices/open')?.[1]).toEqual({ origin: shedOrigin, id: 'p-home' });
});

test('An address and a one-time code work without a found device', { tag: '@ui' }, async ({ page, request }) => {
  const { calls } = await openConnect(page, request, { servers: [], chats: [], nearby: [] });
  await visit(page, '/setup/devices');
  await page.getByRole('button', { name: 'Connect a device' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText('No other dispatch found');
  await modal.getByRole('button', { name: 'Enter an address instead' }).click();
  await modal.getByLabel('Address or one-time link').fill('shed.example.test');
  await modal.getByRole('button', { name: 'I have a one-time code' }).click();
  await modal.getByLabel('One-time code').fill('example-code');
  await modal.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect.poll(() => calls.find(([path]) => path === '/api/devices/join')?.[1]).toEqual({ origin: shedOrigin, code: 'example-code' });
});

test('Every connected device looks the same, and disconnecting says what closes', { tag: '@ui' }, async ({ page, request }) => {
  const { calls } = await openConnect(page, request);
  await visit(page, '/setup/devices');
  const card = page.getByRole('region', { name: 'Shed', exact: true });
  await expect(card).toContainText('Home (open here), Side projects');
  await expect(page.getByRole('region', { name: 'Work laptop', exact: true })).toContainText('Claude, Codex · work');
  await card.getByRole('button', { name: 'Options for Shed' }).click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await expect(page.getByRole('dialog')).toContainText('Home is kept there, and will close on this computer.');
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(card).toHaveCount(0);
  expect(calls).toContainEqual(['/api/devices/forget', { origin: shedOrigin }]);
});

test('This computer opens itself to others from its own card', { tag: '@ui' }, async ({ page, request }) => {
  const { state: shown } = await openConnect(page, request, { servers: [], chats: [] });
  await visit(page, '/setup/devices');
  await page.getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByRole('dialog')).toContainText('tailscale serve --bg http://127.0.0.1:4318');
  const sent = page.waitForRequest('**/api/devices/share');
  await page.getByRole('button', { name: 'Check and turn on' }).click();
  expect((await sent).postDataJSON()).toEqual({ on: true, address: 'https://home-pc.example.ts.net' });
  shown.devices.self = pcOn;
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  const who = page.getByRole('region', { name: 'Devices that can use Home PC' });
  await expect(who.getByRole('listitem').filter({ hasText: 'Work laptop' })).toContainText('Opens Personal · Runs chats here');
  await who.getByRole('button', { name: 'Add a device' }).click();
  await expect(page.getByRole('dialog')).toContainText('You rarely need this');
});

const setupTitle = (page, name) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
const onward = page => page.getByRole('button', { name: 'Continue' }).click();
const setupMap = page => page.getByRole('complementary', { name: 'Your setup so far' });
async function beginSetup(page, request, devices) {
  const opened = await openConnect(page, request, { servers: [], chats: [], ...devices }, { desktop: { setupNeeded: true } });
  const saved = [], keep = path => page.route(path, route => { saved.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]); return route.fulfill({ json: {} }); });
  for (const path of ['**/api/settings', '**/api/devices/name', '**/api/setup/complete']) await keep(path);
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  return { ...opened, saved };
}

test('Setup on a first computer names things, and finishes in the app', { tag: '@ui' }, async ({ page, request }) => {
  const { saved } = await beginSetup(page, request, { profiles: [onPc] });
  await setupTitle(page, 'Do you already use dispatch elsewhere?');
  await page.getByRole('button', { name: /No, start here/ }).click();
  await page.getByLabel('Profile', { exact: true }).fill('');
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await page.getByLabel('Profile', { exact: true }).fill('Side work');
  await page.getByLabel('This computer').fill('Tower');
  await expect(setupMap(page)).toContainText('Side work');
  await onward(page);
  await setupTitle(page, 'Which agents should run here?');
  expect(saved).toEqual([['/api/devices/name', { name: 'Side work' }], ['/api/settings', { key: 'devices.name', value: 'Tower' }]]);
  await page.keyboard.press('Enter');
  await setupTitle(page, 'How should a chat look?');
  await page.getByRole('button', { name: 'Back' }).click();
  await setupTitle(page, 'Which agents should run here?');
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.reveal')).toHaveCount(0);
  await expect(page.getByLabel('Request', { exact: true })).toBeVisible();
  expect(saved.at(-1)).toEqual(['/api/setup/complete', {}]);
});

test('Setup that joins another device opens a profile from it without a dead end', { tag: '@ui' }, async ({ page, request }) => {
  const { state: shown, calls } = await beginSetup(page, request, { profiles: [onPc] }), again = () => page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await page.getByRole('button', { name: /Yes, connect to it/ }).click();
  await page.getByRole('button', { name: /Shed/ }).click();
  await expect(page.getByLabel('Matching number')).toHaveText('835');
  shown.devices.servers = [server];
  shown.devices.joining = joiningDone;
  await again();
  await setupTitle(page, 'What do you want to work on here?');
  await page.route('**/api/devices/open', route => { calls.push(['/api/devices/open', route.request().postDataJSON()]); return route.fulfill({ json: { id: onPc.id } }); });
  await page.getByRole('button', { name: /Side projects/ }).click();
  await setupTitle(page, 'What should we call this computer?');
  expect(calls.find(([path]) => path === '/api/devices/open')[1]).toEqual({ origin: shedOrigin, id: 'p-side' });
  await expect(page.getByLabel('Profile', { exact: true })).toHaveCount(0);
  await expect(setupMap(page)).toContainText('Side projects');
  await expect(setupMap(page)).toContainText('opened on');
});

test('Setup on a server covers its look, and connects a device by number before offering a code', { tag: '@ui' }, async ({ page, request }) => {
  const { saved, state: shown } = await beginSetup(page, request, { self: { ...shedSelf, runs: 'off' }, server: { name: 'Shed', origin: shedOrigin }, asks: [], profiles: [onPc] });
  await setupTitle(page, 'What should we call these?');
  await onward(page);
  await onward(page);
  await setupTitle(page, 'How should a chat look?');
  await onward(page);
  await page.getByRole('button', { name: /In separate worktrees/ }).click();
  await expect.poll(() => saved.at(-1)).toEqual(['/api/settings', { key: 'devices.runs', value: 'worktrees' }]);
  await onward(page);
  await expect(page.getByText('Waiting for a device to ask.')).toBeVisible();
  shown.devices.asks = [asking];
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByRole('button', { name: 'Review' })).toHaveCount(1);
  await expect(page.locator('.join-here')).toContainText(asking.number);
  await page.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText('Waiting for a device to ask.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Connected' })).toContainText('Work laptop');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
  await page.getByRole('button', { name: 'Use a code instead' }).click();
  const sent = page.waitForRequest('**/api/devices/manage');
  await page.getByRole('button', { name: /A computer/ }).click();
  expect((await sent).postDataJSON()).toEqual({ action: 'pair', access: ['p-home', 'p-side', 'run', 'manage'] });
  await expect(page.getByRole('button', { name: 'Connect something else' })).toBeVisible();
});

test('An agent is installed, turned on and signed in from one window', { tag: '@ui' }, async ({ page, request }, info) => {
  const { calls, endTerminal } = await openDevices(page, request);
  await visit(page, '/setup/devices');
  const row = page.getByRole('region', { name: 'Agents on Work laptop' }).getByRole('listitem').filter({ hasText: 'OpenCode' }), modal = page.getByRole('dialog');
  await row.getByRole('button', { name: 'Install' }).click();
  await modal.getByRole('button', { name: 'Install' }).click();
  await expect(modal.getByRole('application')).toContainText('Downloading version');
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();
  await page.screenshot({ path: info.outputPath('installing.png') });
  endTerminal('install-opencode', 0);
  await expect(modal).toContainText('OpenCode is installed. Sign in to use it');
  expect(calls).toContainEqual(['/api/providers', { id: 'opencode', enabled: true }]);
  expect(calls).toContainEqual(['/api/terminals/install-opencode', { close: true }]);
  await modal.getByRole('button', { name: 'Sign in' }).click();
  await expect(modal.getByRole('link', { name: 'Open claude.ai' })).toHaveAttribute('href', /state=(example-){9}$/);
  await expect(modal.getByRole('application')).toBeFocused();
  await page.evaluate(() => { const data = new DataTransfer(); data.setData('text/plain', 'pasted-code'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })); });
  await expect.poll(() => calls).toContainEqual(['/api/terminals/login-opencode', { input: 'pasted-code' }]);
  await page.screenshot({ path: info.outputPath('signing-in.png') });
  endTerminal('login-opencode', 0, 'ready');
  await expect(modal).toContainText('OpenCode is ready on');
  await page.screenshot({ path: info.outputPath('ready.png') });
  await modal.getByRole('button', { name: 'Done' }).click();
  await expect(row).toContainText('Signed in');
});

test('A failed install keeps its output, turns nothing on and can be tried again', { tag: '@ui' }, async ({ page, request }) => {
  const { calls, endTerminal } = await openDevices(page, request);
  await visit(page, '/setup/devices');
  const modal = page.getByRole('dialog');
  await page.getByRole('region', { name: 'Agents on Work laptop' }).getByRole('listitem').filter({ hasText: 'OpenCode' }).getByRole('button', { name: 'Install' }).click();
  await modal.getByRole('button', { name: 'Install' }).click();
  await expect(modal.getByRole('application')).toBeVisible();
  endTerminal('install-opencode', 1);
  await expect(modal).toContainText('Exited with status 1');
  await modal.getByRole('button', { name: 'Try again' }).click();
  await expect(modal.getByRole('button', { name: 'Stop' })).toBeVisible();
  await modal.getByRole('button', { name: 'Stop' }).click();
  await expect(modal).toHaveCount(0);
  expect(calls.filter(([path]) => path === '/api/providers')).toEqual([]);
});

test('A terminal opened before the list knows it still opens', { tag: '@ui' }, async ({ page, request }) => {
  const { state } = await openDevices(page, request);
  await visit(page, '/sessions?open=late');
  await expect(page.locator('.desk-sessions')).toBeVisible();
  state.sessions = [{ id: 'late', name: 'Late shell', profile: 'shell', status: 'running', activity: 'Running', createdAt: new Date().toISOString() }];
  await expect(page.locator('[data-pane-id=late]')).toBeVisible();
  await expect(page.getByText('Session unavailable in this workspace.')).toHaveCount(0);
});

test('A profile says where it is kept and who has it open, and moves on request', { tag: '@ui' }, async ({ page, request }) => {
  const { calls } = await openConnect(page, request);
  await page.goto('/setup#sharing');
  await expect(page).toHaveURL(/\/setup\/profiles$/);
  const current = page.getByRole('region', { name: 'Profile Home' });
  await expect(current).toContainText('Shed holds it');
  await expect(current).toContainText('Work laptop · now');
  await expect(page.getByRole('region', { name: 'Profiles on Shed' })).toContainText('Side projects');
  await expect(page.getByRole('region', { name: 'Profiles on Home PC (this computer)' })).toContainText('Personal');
  await current.getByRole('combobox', { name: 'Kept on' }).click();
  await page.getByRole('option', { name: /this computer/ }).click();
  await expect(page.getByRole('dialog', { name: 'Keep Home on Home PC?' })).toBeVisible();
  await page.getByRole('button', { name: 'Move it' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/profile', { id: 'p-home', keepOn: '' }]);
});

test('A schedule runs in exactly one place, chosen in its editor', { tag: '@ui' }, async ({ page, request }) => {
  const { calls } = await openDevices(page, request);
  await visit(page, '/workflows');
  const row = page.getByRole('region', { name: 'Workflows on your other devices' }).getByRole('listitem');
  await expect(row).toContainText('Runs on Shed');
  await row.getByRole('button', { name: /^Options for/ }).click();
  await page.getByRole('menuitem', { name: 'Edit or move' }).click();
  await page.getByRole('combobox', { name: 'Runs on' }).click();
  await page.getByRole('option', { name: /This computer/ }).click();
  await page.getByRole('button', { name: 'Save paused' }).click();
  await expect.poll(() => calls.at(-1)).toMatchObject(['/api/shared/workflows/w1', { runsOn: 'd1', policy: { source: 'check' } }]);
});

test('Home counts chats on a server with the rest of the work', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ chats: [running, needsClone] }) });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'One item needs you.' })).toBeVisible();
  const counts = page.getByRole('navigation', { name: 'Work', exact: true }), rows = page.getByRole('list', { name: 'Work', exact: true });
  await expect(counts.getByRole('link', { name: '1 Working' })).toBeVisible();
  await counts.getByRole('link', { name: '1 Needs you' }).click();
  await expect(rows.getByRole('listitem')).toHaveCount(1);
  await expect(rows).toContainText('Update the pricing page');
});

test('The logo plays once when the app opens, waits for the service, and any key skips it', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ servers: [], chats: [] }), shared: { state: 'local' } });
  const reveal = page.locator('.reveal');
  await page.goto('/');
  await expect(reveal).toBeVisible();
  await expect(page.getByLabel('Request', { exact: true })).toBeAttached();
  await expect(reveal).toHaveCount(0);
  await expect(page.locator('.rail .brand a')).toHaveCSS('opacity', '1');
  await page.reload();
  await expect(page.getByLabel('Request', { exact: true })).toBeVisible();
  await expect(reveal).toHaveCount(0, { timeout: 300 });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(reveal).toBeVisible();
  await page.keyboard.press('Shift');
  await expect(reveal).toHaveCount(0, { timeout: 300 });
  await expect(page.getByLabel('Request', { exact: true })).toBeVisible();
});

const opened = page => page.addInitScript(() => { window.opened = []; window.open = url => { window.opened.push(url); }; });

test('Each device has its own switch for a connection, and the missing part is set up on that device', { tag: '@ui' }, async ({ page, request }) => {
  await opened(page);
  const { calls } = await openDevices(page, request);
  await visit(page, '/setup/integrations#connectors');
  const list = page.getByRole('list', { name: 'Devices with GitHub' }), shed = list.getByRole('listitem').filter({ hasText: 'Shed' });
  await expect(list.getByRole('listitem').first()).toContainText('Work laptopConnected');
  await expect(shed).toContainText('Off');
  await shed.getByRole('switch', { name: 'GitHub on Shed' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/connection', { origin: shedOrigin, id: 'github', on: true }]);
  await expect(shed).toContainText('Not installed');
  await shed.getByRole('button', { name: 'Set up' }).click();
  await expect.poll(() => page.evaluate(() => window.opened)).toEqual([`${shedOrigin}/pair?show=devices#code=example`]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
});

test('Added connectors show which device has them, and are switched on but never added from another one', { tag: '@ui' }, async ({ page, request }) => {
  const devices = clientDevices(), [shed] = devices.servers;
  shed.connections = [...shed.connections, { id: 'chat', name: 'Team chat', icon: null, on: false, state: 'off', added: true }];
  const { calls } = await openDevices(page, request, { devices, added: [{ id: 'tickets', name: 'Ticket board', description: 'Reads tickets from the team’s board.' }] });
  await visit(page, '/setup/integrations#connectors');
  const row = (name, device) => page.getByRole('list', { name: `Devices with ${name}` }).getByRole('listitem').filter({ hasText: device });
  await expect(row('Ticket board', 'Work laptop')).toContainText('Connected');
  await expect(row('Ticket board', 'Shed')).toContainText('Not added'); await expect(row('Ticket board', 'Shed').getByRole('switch')).toBeDisabled();
  await expect(row('Team chat', 'Work laptop').getByRole('switch')).toBeDisabled();
  await row('Team chat', 'Shed').getByRole('switch', { name: 'Team chat on Shed' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/connection', { origin: shedOrigin, id: 'chat', on: true }]);
  if (process.env.PLUGIN_SHOTS) await page.screenshot({ path: `${process.env.PLUGIN_SHOTS}/1-integrations.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
  if (process.env.PLUGIN_SHOTS) await page.screenshot({ path: `${process.env.PLUGIN_SHOTS}/2-phone.png`, fullPage: true });
});

test('A chat about to run without a connection says so once, and offers to turn it on there', { tag: '@ui' }, async ({ page, request }) => {
  await opened(page);
  const { calls } = await openDevices(page, request);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Runs on Shed/ })).toBeVisible();
  const notice = composer(page).getByRole('status').filter({ hasText: 'GitHub is turned off on Shed' });
  await expect(notice).toContainText('A chat there cannot use it');
  await notice.getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/screen', { origin: shedOrigin, show: 'devices' }]);
  await expect(composer(page)).toContainText('GitHub is not installed on Shed');
  await composer(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(composer(page)).not.toContainText('GitHub is not installed');
});

test('A connection is installed and signed in from the device’s own page', { tag: '@ui' }, async ({ page, request }) => {
  const { calls, endTerminal } = await openDevices(page, request);
  await visit(page, '/setup/devices');
  const panel = page.getByRole('region', { name: 'Connections on Work laptop' });
  await panel.getByRole('button', { name: 'Install' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('downloads GitHub CLI from its publisher and installs it on Work laptop');
  await expect(dialog).toContainText('releases/download');
  await dialog.getByRole('button', { name: 'Install' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/connectors/setup', { id: 'github', step: 'install' }]);
  endTerminal('install-github', 0, 'login');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await expect(dialog).toContainText('Copy the one-time code shown below');
  await expect(dialog.getByRole('link', { name: 'Open github.com' })).toHaveAttribute('href', 'https://github.com/login/device');
  endTerminal('login-github', 0, 'ready');
  await expect(dialog).toContainText('GitHub is ready on Work laptop.');
});

const shots = process.env.QUIRK_SHOTS, shoot = async (page, name, target = page) => { if (!shots) return; await expect(page.locator('.reveal')).toHaveCount(0); await target.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled' }); };
const billing = { name: 'billing', remote: 'example.com/team/billing' }, forge = { id: 'forge', name: 'Forge', on: true, state: 'ready', delivers: true };
const main = page => page.getByRole('main');

for (const scheme of ['light', 'dark'])
  test(`What a chat tested is a list in it, never the lines the agent printed (${scheme})`, { tag: '@ui' }, async ({ page, request }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 1100 });
    await openDevices(page, request);
    await visit(page, `/shared/${changedTurn.id}`);
    const list = page.getByRole('region', { name: 'What was tested' });
    await expect(list.getByRole('listitem')).toHaveCount(5);
    await expect(list).toContainText('2 passed · 1 failed · 1 reported');
    await expect(list).toContainText('A test result could not be read.');
    await expect(page.getByRole('region', { name: 'Not done yet' })).toContainText('Try the form on a phone');
    await expect(main(page)).not.toContainText(/DISPATCH_|scenario|feat\(refund\)/);
    await expect(list.getByText('Open a refund from last year')).toBeHidden();
    await shoot(page, `tested-collapsed-${scheme}`);
    await list.getByText('A refund without a reason still loads').click();
    await list.getByText('The form asks for a reason before').click();
    await expect(list.getByText('status: 200').first()).toBeVisible();
    await shoot(page, `tested-expanded-${scheme}`);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await fits(page)).toBe(true);
    await shoot(page, `tested-phone-${scheme}`);
  });

test('A chat pushed from another device shows its lists and changes, and no push warning', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { turnChange: { branch: 'main', pushed: true } });
  await visit(page, `/shared/${changedTurn.id}`);
  await expect(page.getByRole('region', { name: 'What was tested' }).getByRole('listitem')).toHaveCount(5);
  await expect(page.locator('.shared-facts')).toHaveText('2 files changedmain');
  await expect(main(page)).not.toContainText(/Not pushed|DISPATCH_/);
  await main(page).getByRole('button', { name: '2 files changed' }).click();
  await expect(main(page)).toContainText('Give a reason for this refund.');
});

test('A chat from another device shows its changes read from there, and opens there', { tag: '@ui' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { state, calls } = await openDevices(page, request);
  await visit(page, `/shared/${changedTurn.id}`);
  await main(page).getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(main(page)).toContainText('Give a reason for this refund.');
  expect(calls.find(([path]) => path === '/api/devices/diff')[1]).toEqual({ origin: shedOrigin, run: changedTurn.id });
  await shoot(page, 'chat-with-diff');
  await main(page).getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(main(page)).not.toContainText('Give a reason for this refund.');
  await main(page).getByRole('button', { name: '2 files changed' }).click();
  await expect(main(page)).toContainText('Give a reason for this refund.');
  await main(page).getByRole('button', { name: 'Open on Shed' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/screen', { origin: shedOrigin, show: `chat-${changedTurn.id}` }]);
  state.devices.servers = [offlineShed];
  await visit(page, `/shared/${changedTurn.id}`);
  await main(page).getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(main(page)).toContainText('Shed is offline.');
  await expect(page.getByRole('button', { name: 'Shed is offline' })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits(page)).toBe(true);
});

test('A repository this computer lacks is cloned and added with one click', { tag: '@ui' }, async ({ page, request }) => {
  const { state, calls } = await openDevices(page, request, { missing: [billing] });
  await visit(page, `/shared/${changedTurn.id}`);
  await expect(main(page)).toContainText('billing is not on this computer yet.');
  await shoot(page, 'clone-offered');
  await page.getByRole('button', { name: 'Clone it here' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['/api/devices/repository', { chat: changedTurn.id, remote: billing.remote, action: 'clone' }]);
  await expect(main(page)).toContainText('Downloading · 42%');
  await shoot(page, 'clone-in-progress');
  const again = change => { Object.assign(state.devices.copies[0], change); return page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh'))); };
  await again({ state: 'failed', problem: 'This device could not clone team/billing. Git said: Permission denied (publickey).' });
  await expect(page.getByRole('alert')).toContainText('Permission denied (publickey)');
  await shoot(page, 'clone-failed');
  await page.getByRole('button', { name: 'I already have it' }).click();
  const dialog = page.getByRole('dialog', { name: 'Where is billing?' });
  await dialog.getByRole('button', { name: 'Choose this folder' }).click();
  await expect.poll(() => calls.at(-1)[1]).toMatchObject({ remote: billing.remote, action: 'use' });
  await expect(main(page)).toContainText('billing is on this computer now.');
  await expect(main(page)).toContainText('nothing in it runs by itself');
  await shoot(page, 'clone-done');
  await main(page).getByRole('status').filter({ hasText: 'is on this computer now' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect(main(page)).not.toContainText('billing is on this computer');
});

test('A missing connection is mentioned with room above it, and only for a chat that would use it', { tag: '@ui' }, async ({ page, request }) => {
  const self = { ...clientDevices().self, connections: [{ id: 'github', name: 'GitHub', icon: null, on: true, delivers: true }], repositories: { billing: billing.remote } }, server = { ...shed, connections: [...shed.connections, forge] };
  const { state } = await openDevices(page, request, { devices: clientDevices({ self, servers: [server], chats: [] }) });
  await visit(page, `/shared/${changedTurn.id}`);
  const notice = main(page).getByRole('status').filter({ hasText: 'GitHub is turned off on Shed' }), gap = async bar => (await notice.boundingBox()).y - await bar.evaluate(node => node.getBoundingClientRect().bottom);
  await expect(notice).toBeVisible();
  expect(await gap(page.locator('.composer-bar'))).toBeGreaterThanOrEqual(10);
  await shoot(page, 'notice-spacing');
  state.devices.servers[0].deliveries = { [billing.remote]: 'forge' };
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(notice).toHaveCount(0);
});

for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]])
  test(`A chat started on the server is followed, answered and redirected from here (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
    await page.setViewportSize(viewport);
    const file = (id, caption) => ({ id, name: `${caption}.png`, extension: '.png', mimeType: 'image/png', size: 9000, source: 'shown', caption }), looks = [file('20000000-0000-4000-8000-000000000001', 'Clean'), file('20000000-0000-4000-8000-000000000002', 'Rough')];
    const { run } = running.progress, own = { ...running, id: run.id ?? running.id, chat: null, mine: false, watch: false, from: 'Shed', project: null, title: 'Improve the graphics', input: 'Can we improve the graphics?' };
    const working = { ...own, progress: { ...own.progress, run: { ...run, id: own.id, shown: [looks[0]], writing: 'I am building both looks now.' } } };
    await page.route('**/api/runs/*/artifacts/*', route => route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="${route.request().url().includes('0001') ? '#d9824a' : '#7c5a45'}"/></svg>` }));
    const { state, calls } = await openDevices(page, request, { devices: clientDevices({ chats: [working] }), shared: { ...sharedProfile, threads: [] } });
    await page.route(`/api/devices/chats/${own.id}`, route => { calls.push(['act', route.request().postDataJSON()]); return route.fulfill({ json: {} }); });
    await page.goto('/');
    if (size === 'phone') await page.getByRole('link', { name: 'Chats', exact: true }).click();
    await page.locator('.chat-list').getByRole('region', { name: 'billing' }).filter({ visible: true }).getByRole('link', { name: /Improve the graphics/ }).click();
    const main = page.getByRole('main');
    await expect(main.getByRole('img', { name: 'Clean' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`own-working-${size}.png`) });
    await main.getByLabel('Reply').fill('Keep the desert colours');
    await main.getByRole('button', { name: 'Interrupt and send' }).click();
    await expect.poll(() => calls.filter(([kind]) => kind === 'act').at(-1)?.[1]).toEqual({ action: 'message', input: 'Keep the desert colours' });
    const options = looks.map((item, index) => ({ label: item.caption, description: ['Smooth painted walls', 'Realistic rock'][index], showId: item.id }));
    state.devices.chats = [{ ...own, progress: { ...own.progress, run: { ...working.progress.run, shown: looks, writing: '', question: { id: 'q1', questions: [{ id: 'look', question: 'Which look should the game have?', options }] } } } }];
    await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
    await expect(main.locator('.answer-picture img')).toHaveCount(2);
    await expect(main.getByLabel('Reply')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`own-question-${size}.png`) });
    await main.getByText('Clean', { exact: true }).click();
    await main.getByRole('button', { name: 'Send answer' }).click();
    await expect.poll(() => calls.filter(([kind]) => kind === 'act').at(-1)?.[1].answers).toEqual({ look: 'Clean' });
  });

for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]])
  test(`A new chat starts from a project whose repository only the server has (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
    await page.setViewportSize(viewport);
    const thread = { ...sharedProfile.threads[0], project: null, filed: false, settled: true, repositories: ['player'] }, player = { id: 'elsewhere:aa', name: 'player', remote: 'example.com/team/player', origins: [shedOrigin] };
    const { calls } = await openDevices(page, request, { devices: clientDevices({ chats: [] }), shared: { ...sharedProfile, threads: [thread], repositories: [player] } });
    await page.goto('/');
    if (size === 'phone') await page.getByRole('link', { name: 'Chats', exact: true }).click();
    const section = page.locator('.chat-list').getByRole('region', { name: 'player' }).filter({ visible: true });
    await section.getByRole('button', { name: /^player/ }).hover();
    await section.getByRole('button', { name: 'New chat in player' }).click();
    await expect(composer(page).locator('.choice-note')).toHaveText('player');
    await expect(composer(page).getByRole('button', { name: /^Runs on Shed/ })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`new-there-${size}.png`) });
    await composer(page).getByRole('textbox').first().fill('Make the canyon deeper');
    await page.keyboard.press('Enter');
    await expect.poll(() => calls.find(([url]) => url === '/api/devices/chats')?.[1]).toMatchObject({ origin: shedOrigin, projectId: 'elsewhere:aa', input: 'Make the canyon deeper' });
  });

test('A device’s own screen says where chats run and how to choose another device', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await openDevices(page, request, { devices: { ...clientDevices({ servers: [], chats: [] }), server: { name: 'Shed', origin: shedOrigin } }, shared: { state: 'local' } });
  await visit(page, '/');
  await page.getByRole('button', { name: 'Runs on Shed. Why?' }).click();
  await expect(page.getByRole('menu')).toContainText('You are on Shed’s own screen');
  await expect(page.getByRole('menu')).toContainText('Open dispatch on your own computer to choose where a chat runs.');
  await page.screenshot({ path: testInfo.outputPath('own-screen.png'), animations: 'disabled' });
});

test('A device that knows other devices is called by its name on its own page, never “This computer”', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const mac = { name: 'MacBook', origin: 'https://macbook.example.test' }, plain = clientDevices({ chats: [] });
  await openDevices(page, request, { devices: { ...plain, self: { ...plain.self, name: mac.name }, server: mac }, shared: { state: 'local' } });
  await visit(page, '/');
  await page.getByRole('button', { name: 'Runs on MacBook. Change device' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem').first()).toContainText('Stops when you turn MacBook off'); await expect(menu).toContainText('These are the devices MacBook is connected to.');
  await expect(menu).not.toContainText(/this computer|Connect a device/i); await expect(menu.getByRole('menuitem', { name: /Shed/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('macbook-page.png'), animations: 'disabled' });
});

test('A chat with background work on a device opens there, also from a profile that does not hold it', { tag: '@ui' }, async ({ page, request }) => {
  const run = '10000000-0000-4000-8000-0000000000aa', job = { id: 'j1', chat: run, runId: run, name: 'Copy the iPad', state: 'running', at: new Date().toISOString(), chatTitle: 'Back up the iPad' };
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, pages: true, jobs: [job] }], chats: [] }), shared: { state: 'local' } });
  await visit(page, `/shared/${run}`);
  await expect(page.locator('.there-chat iframe')).toHaveAttribute('src', `/there/${new URL(shedOrigin).host}/chat/${run}`);
  await expect(page.getByRole('main')).not.toContainText('Chat not here yet');
});

test('A laptop that keeps a profile is not promised to be always on', { tag: '@ui' }, async ({ page, request }) => {
  await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, staysOn: false }], chats: [] }) });
  await visit(page, '/workflows');
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByRole('combobox', { name: 'Runs on' }).click();
  await expect(page.getByRole('option', { name: 'Shed · only while it is on' })).toBeVisible(); await expect(page.getByRole('option', { name: /always on/ })).toHaveCount(0);
});

for (const [size, viewport, colorScheme] of [['wide', { width: 1280, height: 900 }, 'dark'], ['phone', { width: 390, height: 844 }, 'light']]) test(`Each device says whose account an agent uses, and signs it out after a warning (${size})`, { tag: '@setup' }, async ({ page, request }, info) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  const { calls } = await openDevices(page, request);
  await visit(page, '/setup/devices');
  const there = page.getByRole('region', { name: 'Agents on Shed' }), claude = there.getByRole('listitem').filter({ hasText: 'Claude' });
  await expect(claude).toContainText('Signed in as studio@example.test');
  await expect(page.locator('.reveal')).toHaveCount(0);
  await claude.scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath(`accounts-${size}.png`), fullPage: true });
  await claude.getByRole('button', { name: 'Sign out' }).click();
  const ask = page.getByRole('dialog', { name: 'Sign out of Claude?' }); await expect(ask).toContainText('studio@example.test is signed out on Shed');
  expect(calls.filter(([path]) => path.endsWith('/signout'))).toEqual([]);
  await page.screenshot({ path: info.outputPath(`sign-out-${size}.png`) });
  await ask.getByRole('button', { name: 'Sign out' }).click(); await expect(ask).toHaveCount(0);
  await expect(claude.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(calls.filter(([path]) => path.endsWith('/signout')).map(([path, input]) => [path.startsWith('/there/'), input])).toEqual([[true, { id: 'claude' }]]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('The providers page shows the account of each provider and signs it out', { tag: '@setup' }, async ({ page, request }, info) => {
  const { state } = await openDevices(page, request); state.providerSettings = { claude: true, codex: true };
  let signedIn = true;
  await page.route('/api/providers/setup', route => route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', state: signedIn ? 'ready' : 'login', account: signedIn ? 'me@example.test' : null }, { id: 'codex', name: 'Codex', state: 'login', account: null }] }));
  await page.route('/api/providers/signout', route => { signedIn = false; return route.fulfill({ json: {} }); });
  await page.route('/api/connections', route => route.fulfill({ json: { connectors: {}, claude: { available: true, authenticated: signedIn, version: '2.0', detail: 'Using your local Claude Code login' }, codex: { available: true, authenticated: false, version: '1.0', detail: 'Run codex login in your terminal, then refresh.' } } }));
  await visit(page, '/setup/integrations');
  const panel = page.locator('#providers'); await expect(panel).toContainText('Signed in as me@example.test');
  await expect(panel.getByRole('button', { name: 'Sign in to Codex' })).toBeVisible();
  await expect(page.locator('.reveal')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('providers.png') });
  await panel.getByRole('button', { name: 'Sign out of Claude Code' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(panel.getByRole('button', { name: 'Sign in to Claude Code' })).toBeVisible(); await expect(panel).not.toContainText('me@example.test');
});
