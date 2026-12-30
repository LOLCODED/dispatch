import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { alsoNarrowAndLight, desktopService, opened } from './desktop-service.mjs';

const songs = ['Harbour Lights', 'Paper Boats', 'Low Tide', 'Night Drive', 'Amber Road', 'Red Kiln', 'Fernway', 'Violet Hour'], colours = ['#d9704f', '#e3b23c', '#5c8f8a', '#7a5ea8', '#2f6d9e', '#b8452f', '#3f7a4d', '#c7a0d6'];
const page = `<h1 id="count"></h1><img id="cover" width="80"><button id="ask">Take the MP3 ones</button><button id="fail">Break</button><script>
dispatch.job(job => { count.textContent = job.progress.done + ' songs home'; if (job.items[0]?.picture) cover.src = job.items[0].picture; });
ask.onclick = () => dispatch.chat('Take the MP3 songs too.'); fail.onclick = () => { throw new Error('covers is not defined'); };</script>`;

async function covers(browser, folder) {
  const tab = await browser.newPage({ viewport: { width: 200, height: 200 } }); mkdirSync(folder, { recursive: true });
  for (const [index, colour] of colours.entries()) { await tab.setContent(`<body style="margin:0;background:${colour}"><div style="width:90px;height:90px;margin:55px;border-radius:${index * 8}px;background:#f4efe0"></div>`); await tab.screenshot({ path: join(folder, `${index}.png`) }); }
  await tab.close();
}
async function fill(browser, service, more = {}) {
  const { live, engine, run } = service, folder = join(engine.dataDir, 'covers'), script = join(engine.dataDir, 'songs.sh');
  await covers(browser, folder);
  writeFileSync(script, `${songs.map((name, index) => `echo "@item ${name} | covers/${index}.png | FLAC, 31 MB"`).join('\n')}\necho "@progress 312/447 songs"\nsleep 120\n`);
  live.jobs.connect();
  const job = await live.jobs.call(run, { action: 'start', name: 'Fill missing songs', command: `sh "${script}"`, cwd: engine.dataDir, ...more });
  await expect.poll(async () => { await live.jobs.tick(); return live.jobs.items.find(item => item.id === job.id).progress?.done; }).toBe(312);
  return job;
}
async function withService(browser, more, body) {
  const service = await desktopService(); service.live.runAccess = () => 'full';
  try { const job = await fill(browser, service, more); await body(service, job, await opened(browser, service, `/chat/${service.run.id}`)); }
  finally { for (const job of service.live.jobs.running) await service.live.jobs.act(job.id, 'stop').catch(() => {}); service.live.jobs.close(); await service.close(); }
}
const strip = page => page.getByRole('region', { name: 'Background jobs', exact: true });

test('A long job shows what arrives above the message box and opens as a page', { tag: '@run' }, async ({ browser }, info) => {
  await withService(browser, {}, async ({ live }, { id }, page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(strip(page)).toContainText('312 of 447'); await expect(strip(page)).toContainText('Violet Hour');
    await expect.poll(() => strip(page).locator('img').evaluateAll(all => all.filter(image => image.naturalWidth > 0).length)).toBe(5);
    await expect(page.getByRole('region', { name: 'Live', exact: true })).toHaveCount(0);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('strip.png') });
    await strip(page).getByRole('button', { name: /Fill missing songs/ }).first().click();
    const job = page.getByRole('region', { name: 'Fill missing songs', exact: true }).filter({ has: page.getByRole('progressbar') });
    await expect(job).toContainText('312of 447 songs'); await expect(job.getByRole('listitem')).toHaveCount(8); await expect(strip(page).locator('img')).toHaveCount(0);
    await expect.poll(() => job.locator('img').evaluateAll(all => all.every(image => image.naturalWidth > 0))).toBe(true);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('page.png') });
    await job.getByRole('button', { name: 'Show the log' }).click(); await expect(job.locator('.job-log')).toContainText('songs.sh');
    await strip(page).getByRole('button', { name: /Fill missing songs/ }).first().click(); await expect(job).toHaveCount(0);
    await alsoNarrowAndLight(page, info, 'strip');
    await page.emulateMedia({ colorScheme: 'light' }); await page.setViewportSize({ width: 390, height: 844 });
    await strip(page).getByRole('button', { name: /Fill missing songs/ }).first().click(); await expect(job).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect.poll(async () => Math.round((await job.boundingBox()).x)).toBeLessThan(16);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('page-narrow.png') });
    await job.getByRole('button', { name: 'Stop Fill missing songs' }).click();
    await expect.poll(() => live.jobs.items.find(item => item.id === id).state).toBe('stopped'); await expect(job).toContainText('Stopped');
  });
});

test('The page an agent made for a job works in its frame, and when it breaks the job is still shown', { tag: '@run' }, async ({ browser }, info) => {
  await withService(browser, { page }, async ({ live, engine, run }, { id }, tab) => {
    await tab.setViewportSize({ width: 1440, height: 900 });
    await strip(tab).getByRole('button', { name: /Fill missing songs/ }).first().click();
    const frame = tab.frameLocator('iframe[title="Fill missing songs"]');
    await expect(frame.getByRole('heading')).toHaveText('312 songs home');
    await expect.poll(() => frame.locator('img').evaluate(image => image.naturalWidth)).toBe(200);
    await frame.getByRole('button', { name: 'Take the MP3 ones' }).click();
    await expect(tab.getByLabel('Continue this ticket')).toHaveValue(/Take the MP3 songs too\./); await tab.getByLabel('Continue this ticket').fill('');
    await frame.getByRole('button', { name: 'Break' }).click();
    const job = tab.getByRole('region', { name: 'Fill missing songs', exact: true }).filter({ has: tab.getByRole('progressbar') });
    await expect(job).toContainText('stopped working'); await expect(job.getByRole('listitem')).toHaveCount(8);
    await tab.screenshot({ animations: 'disabled', path: info.outputPath('broken.png') });
    await job.getByRole('button', { name: 'Ask the agent to fix it' }).click();
    await expect.poll(() => engine.runs.find(item => item.previousRunId === run.id)?.input).toContain('covers is not defined');
    await live.jobs.call(run, { action: 'page', id, page: page.replace('songs home', 'songs are home') });
    await expect(frame.getByRole('heading')).toHaveText('312 songs are home');
    expect(live.jobs.items.find(item => item.id === id).state).toBe('running');
  });
});
