import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { desktopService, opened } from './desktop-service.mjs';

const slide = (title, colour) => `<body style="margin:0;width:360px;height:720px;background:#f6ecdf;font:16px sans-serif;text-align:center"><div style="width:220px;height:220px;margin:70px auto 40px;border-radius:50%;background:${colour}"></div><h1 style="font-size:26px;margin:0 30px">${title}</h1><div style="margin:120px 30px 0;padding:18px;border-radius:12px;background:#25311f;color:#fff">Next</div>`;
// Stands in for an emulator: it shows the next screen on every press it is handed.
const phone = `import { copyFileSync, readFileSync, renameSync } from 'node:fs';
const { DISPATCH_SCREEN: screen, DISPATCH_TAPS: taps } = process.env; let shown = -1;
setInterval(() => { const presses = readFileSync(taps, 'utf8').split('\\n').filter(line => line.includes('"up"')).length % 2; if (presses === shown) return; shown = presses; copyFileSync('slides/' + presses + '.png', screen + '.part'); renameSync(screen + '.part', screen); }, 50);`;

async function emulator(browser, { live, engine, run }) {
  const folder = join(engine.dataDir, 'slides'), tab = await browser.newPage({ viewport: { width: 360, height: 720 } }); mkdirSync(folder, { recursive: true });
  for (const [index, [title, colour]] of [['Know when to water', '#f0c75e'], ['See what is wrong', '#c9dfe6']].entries()) { await tab.setContent(slide(title, colour)); await tab.screenshot({ path: join(folder, `${index}.png`) }); }
  await tab.close(); writeFileSync(join(engine.dataDir, 'phone.mjs'), phone);
  live.jobs.connect();
  return live.jobs.call(run, { action: 'start', name: 'Pixel emulator', command: `"${process.execPath}" phone.mjs`, cwd: engine.dataDir, screen: 'use' });
}
const colourAt = canvas => canvas.evaluate(target => [...target.getContext('2d').getImageData(180, 150, 1, 1).data].slice(0, 3).join());

test('An emulator is live beside the chat, takes presses, and a spot on it can be talked about', { tag: '@run' }, async ({ browser }, info) => {
  const service = await desktopService(); service.live.runAccess = () => 'full';
  try {
    await emulator(browser, service); const page = await opened(browser, service, `/chat/${service.run.id}`); await page.setViewportSize({ width: 1440, height: 900 });
    const screen = page.locator('section.app-view[aria-label="Pixel emulator"]'), canvas = screen.locator('canvas');
    await expect(screen).toContainText('Yours to use'); await expect.poll(() => colourAt(canvas)).toBe('240,199,94');
    const press = async () => { const box = await canvas.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.8); };
    await page.screenshot({ animations: 'disabled', path: info.outputPath('emulator.png') });
    await press(); await expect.poll(() => colourAt(canvas)).toBe('201,223,230');
    await screen.getByRole('button', { name: 'Point at something' }).click(); await press();
    await expect(page.getByLabel('Change This spot')).toBeVisible(); await page.screenshot({ animations: 'disabled', path: info.outputPath('spot.png') });
    expect(await colourAt(canvas)).toBe('201,223,230');
    await page.getByRole('textbox', { name: 'What should change?' }).fill('Make this green'); await page.keyboard.press('Enter');
    await expect.poll(() => service.engine.runs.find(item => item.previousRunId === service.run.id)?.input).toMatch(/Make this green\s+This is about the spot at 1[78]\d, 57\d of 360 × 720 on “Pixel emulator”/);
    expect(service.engine.runs.find(item => item.previousRunId === service.run.id).artifacts.some(artifact => artifact.mimeType === 'image/jpeg')).toBe(true);
    await expect(screen).toBeVisible();
    await page.emulateMedia({ colorScheme: 'light' }); await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Live', exact: true }).first().click(); await expect(canvas).toBeVisible();
    await expect.poll(async () => { const box = await canvas.boundingBox(); return box.height > 250 && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844; }).toBe(true);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('emulator-phone.png') });
  } finally { for (const job of service.live.jobs.running) await service.live.jobs.act(job.id, 'stop').catch(() => {}); service.live.jobs.close(); await service.close(); }
});

test('The agent asks for a window, the browser lets the operator choose it, and its pictures arrive', { tag: '@run' }, async ({ playwright }, info) => {
  const service = await desktopService(), browser = await playwright.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--use-fake-device-for-media-stream'] }); service.live.runAccess = () => 'full';
  try {
    const { live, run } = service; live.jobs.connect(); run.status = 'implementing';
    const page = await opened(browser, service, `/chat/${run.id}`), asked = live.jobs.call(run, { action: 'window', name: 'Blender' }, { signal: new AbortController().signal });
    const card = page.getByRole('region', { name: 'Show Blender' }); await expect(card).toContainText('The agent can look at it, not use it');
    await page.screenshot({ animations: 'disabled', path: info.outputPath('ask.png') });
    await card.getByRole('button', { name: 'Choose the window' }).click();
    const { shown, id } = await asked; expect(shown).toBe(true);
    await expect.poll(async () => (await live.jobs.call(run, { action: 'read', id })).content?.[0].type).toBe('image');
    const screen = page.locator('section.app-view[aria-label="Blender"]'); await expect(screen).toContainText('The agent can only look'); await expect(screen.locator('canvas')).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: info.outputPath('window.png') });
    await screen.getByRole('button', { name: 'Stop Blender' }).click(); await expect(screen).toHaveCount(0); run.status = 'ready';
  } finally { service.live.jobs.close(); await service.close(); await browser.close(); }
});
