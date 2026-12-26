import { test, expect } from './fixtures.mjs';
import { exportRun, view } from './ui-helpers.mjs';

async function start(page, request, input) {
  const project = (await (await request.get('/api/projects')).json()).find(item => item.name === 'Browser tool repository');
  const run = await (await request.post('/api/runs', { data: { mode: 'live', projectId: project.id, input } })).json();
  await expect.poll(async () => (await exportRun(request, run.id)).interactions?.length ?? 0, { timeout: 30_000 }).toBe(1);
  await page.goto(`/runs/${run.id}`);
  return run;
}
const answersOf = async (request, run) => (await exportRun(request, run.id)).interactions[0].answers;

// Moves, undoes, resizes and adds pieces the way a person does, with the real pointer.
async function arrange(page, decision) {
  const board = decision.locator('iframe').contentFrame(), at = async locator => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const drag = async (locator, dx, dy) => { const { x, y } = await at(locator); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up(); };
  const coins = board.getByText('Coins', { exact: true }), health = board.getByText('Health', { exact: true });
  await coins.scrollIntoViewIfNeeded();
  const apart = async () => { const [one, other] = [await at(coins), await at(health)]; return { x: one.x - other.x, y: one.y - other.y }; }, before = await apart();
  await drag(coins, 60, 80);
  expect((await apart()).y).toBeGreaterThan(before.y + 40);
  await board.getByRole('button', { name: 'Undo' }).click();
  expect(await apart()).toEqual(before);
  await drag(coins, 70, 3);
  await health.click();
  await drag(board.locator('[data-edge=e]'), 60, 0);
  await drag(board.locator('#palette button'), 80, 200);
  await board.getByRole('button', { name: 'Use this layout' }).click();
  await expect(decision.getByRole('textbox')).toHaveValue('Moved Coins; resized Health; added Badge');
  await expect(decision.getByRole('list', { name: 'Attached documents' })).toContainText('page-answer.json');
  await decision.getByRole('button', { name: 'Next question' }).click();
}

test('a question shows a picture for each answer, and a playable page fills in the next one', { tag: '@run' }, async ({ page, request }) => {
  const run = await start(page, request, 'Show me the looks'), decision = page.getByRole('region', { name: /^Answer / });
  await expect(page.getByLabel('jump.mjs')).toContainText('player.velocity = height;');
  await expect(decision.locator('.answer-picture img')).toHaveCount(2);
  await expect.poll(() => decision.locator('.answer-picture img').first().evaluate(image => image.naturalWidth)).toBe(480);
  await decision.getByRole('button', { name: 'Look closer at Cool canyon' }).click();
  await expect(page.getByRole('dialog', { name: /cool.png/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await decision.getByRole('button', { name: /^B?\s*Cool canyon/ }).click();
  await decision.getByRole('button', { name: 'Next question' }).click();
  await arrange(page, decision);
  const tuner = decision.locator('iframe').contentFrame();
  const jump = decision.locator('.shown').last(), fullScreen = decision.getByRole('button', { name: 'Full screen' }), leave = decision.getByRole('button', { name: 'Exit full screen' });
  await tuner.getByRole('slider').fill('9');
  for (const exit of [() => leave.click(), () => page.keyboard.press('Escape'), async () => { await tuner.getByRole('slider').focus(); await page.keyboard.press('Escape'); }]) {
    await fullScreen.click();
    expect(await jump.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
    for (const x of [4, page.viewportSize().width / 2]) expect(await jump.evaluate((element, x) => element.contains(document.elementFromPoint(x, 300)), x)).toBe(true);
    await expect(tuner.getByRole('slider')).toHaveValue('9');
    await exit(); await expect(leave).toHaveCount(0);
  }
  await fullScreen.click(); await leave.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Exit full screen');
  await page.screenshot({ path: test.info().outputPath('full-screen.png'), animations: 'disabled' });
  await tuner.getByRole('slider').fill('12');
  await tuner.getByRole('button', { name: 'Use this jump' }).click();
  await expect(decision.getByRole('textbox')).toHaveValue('Jump height 12');
  expect(await answersOf(request, run)).toBeUndefined();
  await decision.locator('button[type=submit]').click();
  await expect.poll(() => answersOf(request, run)).toEqual({ look: 'Cool canyon', hud: 'Moved Coins; resized Health; added Badge', jump: 'Jump height 12' });
  await expect(page.locator('.living-history .shown')).toHaveCount(5);
  const { artifacts } = await exportRun(request, run.id), sent = artifacts.find(artifact => artifact.name === 'page-answer.json');
  const layout = await (await request.get(`/api/runs/${run.id}/artifacts/${sent.id}`)).json(), piece = name => layout.pieces.find(item => item.name === name);
  expect([layout.width, piece('Coins').y, piece('Coins').changed, piece('Health').x, piece('Badge').changed]).toEqual([1200, 100, 'moved', 600, 'added']);
  expect(piece('Health').width).toBeGreaterThan(250);
});

test('the browser is live, and the operator takes it over while the agent waits', { tag: '@run' }, async ({ page, request }) => {
  const run = await start(page, request, 'Wait for me to sign in');
  await view(page, 'Browser');
  const video = page.getByRole('img', { name: 'Live picture of the browser' });
  await expect(video).toBeVisible();
  await page.getByRole('button', { name: 'Take over, for example to sign in' }).click();
  await expect(page.getByRole('textbox', { name: 'Type into the page' })).toBeFocused();
  const before = await video.evaluate(canvas => canvas.toDataURL()), box = await video.boundingBox(), size = await video.evaluate(({ width, height }) => ({ width, height }));
  const target = (await (await request.get(`/api/runs/${run.id}/steps?limit=50`)).json()).steps.find(step => step.kind === 'browser.step').elements.find(element => element.tag === 'button').box;
  await video.click({ position: { x: (target.x + target.width / 2) * box.width / size.width, y: (target.y + target.height / 2) * box.height / size.height } });
  await expect.poll(() => video.evaluate(canvas => canvas.toDataURL())).not.toBe(before);
  await page.getByRole('button', { name: 'Give it back to the agent' }).click();
  await view(page, 'Chat');
  await page.getByRole('button', { name: /Go on/ }).click();
  await page.getByRole('region', { name: /^Answer / }).locator('button[type=submit]').click();
  await expect.poll(async () => (await exportRun(request, run.id)).status, { timeout: 30_000 }).toBe('ready');
});
