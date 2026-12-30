import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { alsoNarrowAndLight, desktopService, opened } from './desktop-service.mjs';

const shop = `import { createServer } from 'node:http';
const page = \`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px sans-serif;background:#f4f5ef}nav{padding:20px;background:#fff}h1{font-size:40px;margin:32px 20px}button{margin:0 20px;padding:12px 20px;font:inherit}</style><nav>Rig shop</nav><h1>Rigs by price</h1><button onclick="this.textContent='Sold out hidden'">Hide sold out</button>\`;
createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(page); }).listen(0, '127.0.0.1', function () { console.log('port ' + this.address().port); });`;

async function serve(service) {
  const { live, engine, run } = service, file = join(engine.dataDir, 'shop.mjs');
  writeFileSync(file, shop.replace('listen(0,', 'listen(Number(process.argv[2]),'));
  const { freePort } = await import('../../src/browser-smoke.mjs'), port = await freePort();
  live.jobs.connect();
  return live.jobs.call(run, { action: 'start', name: 'Rig shop', command: `"${process.execPath}" "${file}" ${port}`, cwd: engine.dataDir, url: `http://127.0.0.1:${port}` });
}

test('An app the agent starts opens beside the chat, can be used, and a part of it can be pointed at', { tag: '@run' }, async ({ browser }, info) => {
  test.setTimeout(90_000);
  const service = await desktopService(), { engine, live, run } = service;
  live.runAccess = () => 'full';
  try {
    const { id } = await serve(service), page = await opened(browser, service, `/chat/${run.id}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    const app = page.getByRole('region', { name: 'Rig shop', exact: true }).filter({ has: page.getByRole('button', { name: 'Phone size' }) }), picture = app.getByRole('img', { name: 'Rig shop, live' });
    await expect(picture).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('region', { name: 'Background jobs', exact: true })).toHaveCount(0);
    const changes = page.getByRole('region', { name: 'Changes', exact: true }), stage = app.locator('.app-stage');
    await expect(changes).toHaveCount(0);
    await expect.poll(async () => picture.evaluate((canvas, width) => Math.abs(canvas.width - width), (await stage.boundingBox()).width)).toBeLessThan(3);
    await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('beside.png') });

    await app.getByRole('button', { name: 'Point at something to change' }).click();
    const part = app.getByRole('button', { name: /<button> “Hide sold out”/ });
    await part.hover(); const box = await part.boundingBox();
    await part.click();
    const ask = page.getByRole('dialog', { name: 'Change Hide sold out' });
    await expect(ask.getByLabel('What should change?')).toBeFocused();
    await page.screenshot({ path: info.outputPath('pointing.png') });
    await page.keyboard.press('Escape'); await expect(ask).toHaveCount(0); await page.keyboard.press('Escape'); await expect(part).toHaveCount(0);

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await app.getByRole('button', { name: 'Point at something to change' }).click();
    await app.getByRole('button', { name: /<button> “Sold out hidden”/ }).click();
    await ask.or(page.getByRole('dialog')).getByLabel('What should change?').fill('Make this a switch');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => engine.runs.find(item => item.previousRunId === run.id)?.input).toContain('Make this a switch\n\nThis is about <button> “Sold out hidden”');
    await expect(page.getByRole('region', { name: 'Chat', exact: true })).toContainText('Make this a switch');

    await page.getByRole('group', { name: 'Tiles' }).getByRole('button', { name: 'Changes' }).click(); await expect(changes).toBeVisible();
    await page.getByRole('button', { name: 'Show', exact: true }).first().click(); await expect(changes).toHaveCount(0);
    await app.getByRole('button', { name: 'Phone size' }).click();
    await expect.poll(() => picture.evaluate(canvas => [canvas.width, canvas.height])).toEqual([390, 844]);
    await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('phone-size.png') });
    await app.getByRole('button', { name: 'Phone size' }).click();
    await alsoNarrowAndLight(page, info, 'chat');
    await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Live', exact: true }).click();
    await expect(picture).toBeVisible({ timeout: 30_000 }); await page.waitForTimeout(800); await page.screenshot({ path: info.outputPath('app-narrow.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await app.getByRole('button', { name: 'Stop Rig shop' }).click();
    await expect(app).toHaveCount(0); expect(live.jobs.items.find(job => job.id === id).state).toBe('stopped');
  } finally { for (const job of live.jobs.running) await live.jobs.act(job.id, 'stop').catch(() => {}); live.jobs.close(); await live.appViews.close(); await service.close(); }
});
