import { expect, test } from '@playwright/test';
import { computer, home, serverProcess } from '../device-double.mjs';

test.use({ httpCredentials: { username: 'desktop', password: 'test' } });

// A server in its own process and a computer connected to it, both with the real app.
async function twoDevices(access = [home, 'run', 'manage']) {
  const undo = [], t = { after: step => undo.unshift(step) }, server = await serverProcess(t), laptop = await computer(t, server, 'Laptop');
  await laptop.join(access); await laptop.keep(); await laptop.until(async () => (await laptop.shared()).synced, 'level');
  return { server, laptop, there: `http://127.0.0.1:${server.port}`, here: `http://127.0.0.1:${laptop.http.address().port}`, end: async () => { for (const step of undo) await step(); } };
}

for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]])
  test(`A chat on a server is the same page on a computer, down to its panels (${size})`, { tag: '@ui' }, async ({ context }, testInfo) => {
    const { server, laptop, there, here, end } = await twoDevices();
    try {
      await server.tell({ panels: true });
      const { id } = await server.tell({ ask: 'hold the first look', project: true }); await server.tell({ show: id, html: '<p style="font-size:40px">Two looks</p>' });
      await laptop.until(async () => (await laptop.chat(id))?.progress.run, 'the laptop sees it');
      const own = await context.newPage(), away = await context.newPage();
      for (const page of [own, away]) await page.setViewportSize(viewport);
      await own.goto(`${there}/chat/${id}`); await away.goto(`${here}/shared/${id}`);
      const frame = away.frameLocator('.there-chat iframe'), pages = [own.locator('main.run-page'), frame.locator('main.run-page')];
      for (const main of pages) await expect(main.frameLocator('iframe.shown-page').getByText('Two looks')).toBeVisible();
      const names = main => main.locator('.run-heading, .run-body').getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label') || item.textContent));
      const where = 'Runs on Shed. Why?', framed = await names(pages[1]);
      expect(framed).toContain(where);
      expect(framed.filter(name => name !== where)).toEqual(await names(pages[0]));
      const box = async main => { const { x, y, width, height } = await main.boundingBox(); return [x, y, width, height].map(Math.round); };
      expect(await box(pages[1])).toEqual(await box(pages[0]));
      await own.screenshot({ path: testInfo.outputPath(`there-${size}.png`) }); await away.screenshot({ path: testInfo.outputPath(`here-${size}.png`) });

      await pages[1].getByRole('button', { name: 'Activity', exact: true }).click();
      await expect(pages[1].getByRole('button', { name: 'Activity', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await pages[1].getByRole('button', { name: 'Sample ticket', exact: true }).click();
      const panel = pages[1].frameLocator('iframe[title="Sample ticket"]');
      await panel.getByRole('button', { name: 'Follow' }).click();
      await expect(panel.getByRole('status')).toHaveText('01234');
      await away.screenshot({ path: testInfo.outputPath(`panel-${size}.png`) });
      await pages[1].getByRole('button', { name: 'Cancel run' }).click();
      await expect(pages[0].locator('.run-state')).toContainText('Cancelled'); await expect(pages[1].locator('.run-state')).toContainText('Cancelled');
      await laptop.until(async () => (await laptop.shared()).threads.some(item => item.id === id), 'its turn arrives');
      await expect(pages[1].locator('.run-state')).toContainText('Cancelled');
      await pages[1].getByRole('link', { name: 'Back to Home' }).click();
      await expect(away).toHaveURL(`${here}/`);
    } finally { await end(); }
  });

test('Settings stay with the computer that shows the page', { tag: '@ui' }, async ({ context }) => {
  const { server, laptop, here, there, end } = await twoDevices();
  try {
    const { id } = await server.tell({ ask: 'hold on', project: true }); await laptop.until(async () => (await laptop.chat(id))?.progress.run, 'the laptop sees it');
    await laptop.call('/api/settings', { key: 'appearance.theme', value: 'dark' }); await server.set('appearance.theme', 'light');
    const page = await context.newPage(); await page.goto(`${here}/shared/${id}`);
    const root = page.frameLocator('.there-chat iframe').locator('html');
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await laptop.call('/api/settings', { key: 'appearance.theme', value: 'light' });
    await expect(root).toHaveAttribute('data-theme', 'light');
    expect((await (await context.request.get(`${there}/api/workspace`)).json()).preferences.values['appearance.theme']).toBe('light');
  } finally { await end(); }
});

test('An open chat stays while its device is away, says so, and catches up by itself', { tag: '@ui' }, async ({ context }, testInfo) => {
  const { server, laptop, here, end } = await twoDevices();
  try {
    const { id } = await server.tell({ ask: 'hold the build', project: true }); await laptop.until(async () => (await laptop.chat(id))?.progress.run, 'the laptop sees it');
    const page = await context.newPage(); await page.setViewportSize({ width: 1280, height: 800 }); await page.goto(`${here}/shared/${id}`);
    const chat = page.frameLocator('.there-chat iframe'), away = page.getByText('Shed is not answering.');
    await expect(chat.locator('.run-state')).toBeVisible();
    await expect(away).toHaveCount(0);
    await server.kill();
    await expect(away).toBeVisible();
    await expect(chat.locator('main.run-page')).toContainText('hold the build');
    await page.screenshot({ path: testInfo.outputPath('away.png'), animations: 'disabled' });
    server.release(); await server.start();
    await expect(away).toHaveCount(0);
    await expect(chat.getByRole('button', { name: /^Runs on Shed/ })).toHaveAttribute('title', 'This chat is on Shed', { timeout: 20_000 });
    await expect(chat.locator('.run-state')).not.toContainText(/Implementing|Working/, { timeout: 20_000 });
  } finally { await end(); }
});

for (const [size, viewport] of [['wide', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]])
  test(`Something new is made on a server without leaving this computer, and its private repository can be tried again (${size})`, { tag: '@ui' }, async ({ context }, testInfo) => {
    const { server, laptop, here, end } = await twoDevices(), shot = (page, name) => page.screenshot({ path: testInfo.outputPath(`${name}-${size}.png`), animations: 'disabled' });
    try {
      await server.tell({ starter: { host: { fails: 'The token may not create repositories.' } } });
      await laptop.until(async () => (await laptop.devices()).servers[0].connections?.some(({ starter }) => starter), 'the starter is known here');
      const page = await context.newPage(); await page.setViewportSize(viewport); await page.goto(here);
      const entry = page.getByRole('button', { name: 'New sketch on Shed' });
      if (size === 'phone') await page.getByRole('link', { name: 'Chats', exact: true }).click();
      await entry.click();
      const modal = page.getByRole('dialog', { name: 'New sketch on Shed' });
      await expect(modal.getByLabel('In folder on Shed')).toHaveValue(/work$/);
      await modal.getByLabel('Name', { exact: true }).fill('Paper Boat'); await modal.getByLabel('Idea').fill('Folds itself when you tap it.');
      await modal.getByLabel('Also create the private repository').check(); await shot(page, 'form');
      await modal.getByRole('button', { name: 'Create' }).click(); await expect(modal).toHaveCount(0);
      const box = page.getByLabel('Request', { exact: true }), note = page.locator('.notice', { hasText: 'Paper Boat on Shed has no private repository yet' });
      await expect(box).toHaveValue('Start Paper Boat. Folds itself when you tap it.');
      await expect(page.getByRole('button', { name: 'Runs on Shed. Change device' })).toBeVisible(); await expect(page.locator('.choice-note', { hasText: 'Paper Boat' })).toBeVisible();
      await expect(note).toContainText('The token may not create repositories.'); await page.waitForTimeout(800); await shot(page, 'draft');
      expect(new URL(page.url()).origin).toBe(here); expect(await server.runs()).toEqual([]);
      await page.goto(`${here}/library`); await expect(note).toBeVisible(); await shot(page, 'library');
      if (size === 'wide') {
        await server.tell({ starter: { host: { fails: null } } }); await server.set('connectors.codehost.actions.make', false);
        await expect(note).toContainText('Create private repositories is turned off for Code Host.'); await shot(page, 'turned-off');
        await note.getByRole('button', { name: 'Turn on and try again' }).click(); await expect(note).toHaveCount(0);
      }
      await page.goBack(); await expect(box).toHaveValue(/Start Paper Boat/); await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page).toHaveURL(/\/shared\//); await expect.poll(async () => (await server.runs()).map(run => run.input)).toEqual(['Start Paper Boat. Folds itself when you tap it.']);
      const chat = page.frameLocator('.there-chat iframe'), there = chat.locator('.notice', { hasText: 'Paper Boat has no private repository yet' });
      await expect(chat.locator('main.run-page')).toContainText('Start Paper Boat');
      if (size === 'phone') {
        await expect(there).toBeVisible(); await page.waitForTimeout(800); await shot(page, 'chat'); await page.setViewportSize({ width: 1280, height: 800 }); await shot(page, 'chat-on-computer');
        await server.tell({ starter: { host: { fails: null } } }); await there.getByRole('button', { name: 'Try again' }).click();
      }
      await expect(there).toHaveCount(0);
    } finally { await end(); }
  });

test('A server that goes away while it makes something says so in the form, and nothing typed is lost', { tag: '@ui' }, async ({ context }, testInfo) => {
  const { server, laptop, here, end } = await twoDevices();
  try {
    await server.tell({ starter: { kit: { hangs: true } } }); await laptop.until(async () => (await laptop.devices()).servers[0].connections?.some(({ starter }) => starter), 'the starter is known here');
    const page = await context.newPage(); await page.setViewportSize({ width: 1280, height: 800 }); await page.goto(here); await page.getByRole('button', { name: 'New sketch on Shed' }).click();
    const modal = page.getByRole('dialog', { name: 'New sketch on Shed' }), name = modal.getByLabel('Name', { exact: true });
    await name.fill('Kite'); await modal.getByRole('button', { name: 'Create' }).click(); await expect(modal.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    await server.kill(); await expect(modal.getByRole('alert')).toContainText('it is not known whether Kite was made'); await expect(name).toHaveValue('Kite');
    await page.screenshot({ path: testInfo.outputPath('gone.png'), animations: 'disabled' });
  } finally { await end(); }
});

test('Opening a new reply from a server marks it as read there, without a complaint here', { tag: '@ui' }, async ({ context }) => {
  const { server, laptop, here, end } = await twoDevices();
  try {
    const { id } = await server.tell({ ask: 'say something', project: true }), refused = [];
    await laptop.until(async () => { const { threads, marks } = await laptop.shared(); return threads.some(item => item.id === id) && Object.values(marks ?? {}).includes('fresh'); }, 'its new reply arrives');
    const page = await context.newPage(); await page.setViewportSize({ width: 1280, height: 800 });
    page.on('response', response => { if (response.request().method() === 'POST' && response.status() >= 400) refused.push(new URL(response.url()).pathname); });
    await page.goto(here);
    const row = page.locator('.chat-list').getByRole('link', { name: /say something/ });
    await expect(page.locator('.chat-list [data-kind=fresh]')).toHaveCount(1);
    await row.click();
    await expect(page.frameLocator('.there-chat iframe').locator('main.run-page')).toBeVisible();
    await expect(page.locator('.chat-list [data-kind=fresh]')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('.chat-list').getByRole('alert')).toHaveCount(0);
    expect(refused).toEqual([]);
  } finally { await end(); }
});

for (const [size, viewport] of [['wide', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]])
  test(`Work saved on a server is listed in Work here, and starts from there (${size})`, { tag: '@ui' }, async ({ context }, testInfo) => {
    const { server, laptop, here, there, end } = await twoDevices();
    try {
      const { id } = await server.tell({ ask: 'build it', project: true }), items = ['Add the sounds', 'Try it on a phone'];
      await laptop.until(async () => (await laptop.shared()).threads.some(item => item.id === id), 'its turn arrives');
      await server.tell({ leftover: id, items });
      const settled = await context.request.post(`${there}/api/runs/${id}/remaining`, { data: { action: 'task' } });
      expect(settled.ok()).toBe(true);
      const page = await context.newPage(); await page.setViewportSize(viewport); await page.goto(`${here}/shared/${id}`);
      const card = page.frameLocator('.there-chat iframe').getByRole('region', { name: 'Saved for later' });
      await expect(card.getByRole('listitem')).toHaveText(items);
      await card.getByRole('button', { name: 'Open in Work' }).click();
      await expect(page).toHaveURL(`${here}/#tasks`);
      const row = page.getByRole('list', { name: 'Work', exact: true }).getByRole('listitem').filter({ hasText: 'Build the work left over from' });
      await expect(row).toHaveAttribute('data-group', 'saved'); await expect(row.locator('.work-place')).toContainText('Shed');
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.locator('.reveal')).toHaveCount(0);
      await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`elsewhere-${size}.png`) });
      await expect(row).toContainText('Add the sounds · Try it on a phone');
      await row.getByRole('button', { name: 'See and edit the prompt' }).click();
      const prompt = row.getByLabel('Task instructions'); await expect(prompt).toHaveValue(/- Add the sounds\n- Try it on a phone/);
      await expect(row.getByRole('button', { name: /^Start / })).toHaveCount(0);
      await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`prompt-${size}.png`) });
      await prompt.fill((await prompt.inputValue()).replace('Try it on a phone', 'Make it louder'));
      await row.getByRole('button', { name: 'Save changes' }).click();
      await expect(prompt).toHaveCount(0); await expect(row).toContainText('Add the sounds · Make it louder');
      expect((await (await context.request.get(`${there}/api/tasks`)).json())[0].input).toContain('Make it louder');
      await row.getByRole('button', { name: /^Start / }).click();
      await expect(page).toHaveURL(/\/shared\/[a-f0-9-]{36}$/);
      await expect(page.frameLocator('.there-chat iframe').getByRole('heading', { level: 1 })).toContainText('Build the work left over from');
      await page.goto(`${here}/#tasks`); await expect(page.getByRole('heading', { name: 'Work', exact: true })).toBeVisible();
      await expect(row.and(page.locator('[data-group=saved]'))).toHaveCount(0);
    } finally { await end(); }
  });

for (const [size, viewport, colorScheme] of [['wide', { width: 1280, height: 800 }, 'dark'], ['phone', { width: 390, height: 844 }, 'light']])
  test(`A terminal open on a server is a tab on the CLI page here (${size})`, { tag: '@ui' }, async ({ context }, testInfo) => {
    const { server, laptop, here, end } = await twoDevices();
    try {
      const page = await context.newPage(), tab = page.locator('.session-tab'), names = async () => (await server.tell({ terminals: true })).names;
      await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme }); await page.goto(`${here}/sessions`);
      await expect(page.getByText('Open a terminal')).toBeVisible();
      const { id } = await server.tell({ terminal: 'Working on it. ', name: 'Fix publishing for the new window' });
      await expect(tab).toHaveCount(1); await expect(tab).toContainText('Fix publishing for the new window'); await expect(tab).toContainText('On Shed');
      const screen = page.getByRole('application'); await expect(screen).toContainText('Working on it.');
      await screen.click(); await page.keyboard.type('go on'); await expect(screen).toContainText('Working on it. go on');
      await expect(page.locator('.reveal')).toHaveCount(0);
      await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`terminal-there-${size}.png`) });
      await page.reload(); await expect(tab).toHaveCount(1); await expect(page.getByText('did not come back')).toHaveCount(0);

      const chat = await server.tell({ ask: 'say something', project: true });
      await server.tell({ handedOver: chat.id, title: 'Fix publishing', tab: id });
      await laptop.until(async () => (await laptop.shared()).threads.some(item => item.id === chat.id), 'its turn arrives');
      await page.goto(`${here}/shared/${chat.id}`);
      const card = page.frameLocator('.there-chat iframe').getByRole('region', { name: 'Handed over: Fix publishing' });
      await card.getByRole('link', { name: 'Open' }).click();
      await expect(page).toHaveURL(`${here}/sessions`); await expect(page.locator('.there-chat')).toHaveCount(0);
      await expect(tab).toHaveCount(1); await expect(screen).toContainText('Working on it. go on');

      await tab.locator('.session-dismiss').click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
      await expect(tab).toHaveCount(0); await expect.poll(names).toEqual([]);
    } finally { await end(); }
  });
