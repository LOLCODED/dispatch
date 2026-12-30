import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { alsoNarrowAndLight, desktopService, opened } from './desktop-service.mjs';

const fixture = name => new URL(`../fixtures/office/${name}.xlsx`, import.meta.url), same = (path, name) => readFileSync(path).equals(readFileSync(fixture(name)));
const cover = (page, name) => page.getByRole('region', { name, exact: true }).filter({ has: page.getByRole('button', { name: 'Back to chat' }) });

async function withFile(browser, name, prepare, body) {
  const service = await desktopService(), path = join(service.engine.dataDir, name); service.live.runAccess = () => 'full';
  try {
    prepare(path); await service.live.shown.call(service.run, { items: [{ path, live: true }] });
    await body(service, path, await opened(browser, service, `/chat/${service.run.id}`));
  } finally { await service.close(); }
}

test('A spreadsheet changes in front of you, a cell can be talked about, and all of it can be undone', { tag: '@run' }, async ({ browser }, info) => {
  await withFile(browser, 'budget.xlsx', path => copyFileSync(fixture('budget-before'), path), async ({ run, engine }, path, page) => {
    run.status = 'implementing'; await page.reload();
    await page.getByRole('button', { name: /budget\.xlsx/ }).click();
    const file = cover(page, 'budget.xlsx'), changed = file.locator('td[data-changed]');
    await expect(file).toContainText('The agent is changing it'); await expect(changed).toHaveCount(0);
    copyFileSync(fixture('budget-after'), path);
    await expect(changed).toHaveCount(4); await expect(changed.first()).toContainText('7138'); await expect(file.locator('tr[data-row=added]')).toContainText('Bus pass');
    await page.screenshot({ animations: 'disabled', path: info.outputPath('working.png') });
    run.status = 'ready'; await expect(file).toContainText('Saved');
    await file.getByRole('button', { name: 'Hide the changes' }).click(); await expect(changed).toHaveCount(0); await file.getByRole('button', { name: 'Show the changes' }).click();
    await file.getByRole('button', { name: /^C5 on Budget/ }).click(); await page.screenshot({ animations: 'disabled', path: info.outputPath('ask.png') });
    await page.getByRole('textbox', { name: 'What should change?' }).fill('Keep this at 80'); await page.keyboard.press('Enter');
    await expect(file.locator('.changing-note')).toContainText('Keep this at 80');
    await expect.poll(() => engine.runs.find(item => item.previousRunId === run.id)?.input).toContain('This is about C5 on Budget (“60”) in budget.xlsx.');
    await expect(file.getByRole('button', { name: 'Undo all' })).toBeEnabled();
    await alsoNarrowAndLight(page, info, 'sheet');
    await file.getByRole('button', { name: 'Undo all' }).click(); await expect(file).toContainText('Changes undone'); expect(same(path, 'budget-before')).toBe(true);
    const card = page.getByRole('button', { name: /budget\.xlsx/ });
    await page.keyboard.press('Escape'); await expect(file).toHaveCount(0); await expect(card).toContainText('Changes undone'); await card.click();
    await file.getByRole('button', { name: 'Put back' }).click(); await expect(changed).toHaveCount(4); expect(same(path, 'budget-after')).toBe(true);
    await page.keyboard.press('Escape'); await expect(file).toHaveCount(0); await expect(card).toContainText('5 changes');
  });
});

test('Text shows the lines that went and came', { tag: '@run' }, async ({ browser }, info) => {
  await withFile(browser, 'letter.txt', path => writeFileSync(path, 'Dear Sam,\n\nI will come on Monday.\n\nRegards\n'), async (service, path, page) => {
    writeFileSync(path, 'Dear Sam,\n\nI will come on Tuesday, if that suits you.\nBring the cake tin.\n\nRegards\n');
    await page.reload(); await page.getByRole('button', { name: /letter\.txt/ }).click();
    const file = cover(page, 'letter.txt');
    await expect(file.locator('[data-row=removed]')).toHaveText('−I will come on Monday.'); await expect(file.locator('[data-row=added]')).toHaveCount(2);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('text.png') });
    await alsoNarrowAndLight(page, info, 'text');
  });
});
