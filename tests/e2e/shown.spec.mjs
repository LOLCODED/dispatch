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
  const tuner = decision.locator('iframe').contentFrame();
  await decision.getByRole('button', { name: 'Full screen' }).click();
  await tuner.getByRole('slider').fill('12');
  await tuner.getByRole('button', { name: 'Use this jump' }).click();
  await expect(decision.getByRole('textbox')).toHaveValue('Jump height 12');
  expect(await answersOf(request, run)).toBeUndefined();
  await decision.locator('button[type=submit]').click();
  await expect.poll(() => answersOf(request, run)).toEqual({ look: 'Cool canyon', jump: 'Jump height 12' });
  await expect(page.locator('.living-history .shown')).toHaveCount(4);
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
