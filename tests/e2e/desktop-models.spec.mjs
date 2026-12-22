import { test, expect } from './fixtures.mjs';

async function openCatalog(page, request, count = 400) {
  const original = await (await request.get('/api/workspace')).json();
  const models = Array.from({ length: count }, (_, index) => ({
    provider: 'codex', model: 'star-' + index, displayName: 'Star ' + index,
    isDefault: index === count - 1, defaultReasoningEffort: 'high',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
  }));
  models.push({ provider: 'claude', model: 'moon', displayName: 'Moon', supportedReasoningEfforts: [] });
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], sessions: [], activity: [], workflows: [],
    modelDefault: { provider: 'codex', model: 'star-' + (count - 1), effort: 'high', source: 'provider' },
    providerSettings: { codex: true, claude: true }, modelCatalog: { models, allModels: models } };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.goto('/');
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  const trigger = page.getByLabel('Model', { exact: true });
  await trigger.click();
  const search = page.getByRole('combobox', { name: 'Search models' });
  await expect(search).toBeFocused();
  return { trigger, search, popup: page.locator('.search-select').filter({ has: search }) };
}

test('Home keeps large catalogs compact and lets me browse a provider or search across all providers', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { trigger, search, popup } = await openCatalog(page, request);
  const choices = popup.getByRole('option');
  await expect(trigger).toContainText('Provider default · Star 399');
  await expect(popup.getByRole('group', { name: 'Codex', exact: true }).getByRole('option')).toHaveCount(3);
  await expect(popup.locator('[data-value="codex:star-399"]')).toBeVisible();
  await expect(popup.getByRole('option', { name: 'Moon' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('model-overview.png'), animations: 'disabled' });
  await popup.getByRole('button', { name: 'Show all Codex' }).click();
  await expect(choices).toHaveCount(8);
  await expect(popup.getByRole('button', { name: 'Codex', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await search.press('PageDown');
  await expect(popup.getByRole('navigation')).toContainText('2 / 50');
  await popup.getByRole('button', { name: 'Previous page' }).click();
  await expect(popup.getByRole('navigation')).toContainText('1 / 50');
  await search.fill('claude moon');
  await expect(choices).toHaveCount(1);
  await search.press('Enter');
  await expect(trigger).toHaveAttribute('data-value', 'claude:moon');
  await expect(page.getByRole('slider', { name: 'Model reasoning' })).toHaveCount(0);
});

test('Model search supports keyboard selection, reasoning adjustments and narrow screens', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { trigger, search, popup } = await openCatalog(page, request);
  await popup.getByRole('button', { name: 'Claude Code' }).click();
  await expect(popup.getByRole('option')).toHaveCount(1);
  await popup.getByRole('button', { name: 'All', exact: true }).click();
  await search.fill('nothing here');
  await expect(popup.getByText('No matches')).toBeVisible();
  await search.fill('star-32');
  await expect(popup.getByRole('option')).toHaveCount(8);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(trigger).toHaveAttribute('data-value', 'codex:star-320');
  const slider = page.getByRole('slider', { name: 'Model reasoning' });
  await expect(slider).toHaveAttribute('aria-valuetext', 'high');
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', 'low');
  await trigger.click();
  await expect(popup.locator('[data-value="codex:star-320"]')).toHaveAttribute('aria-selected', 'true');
  const bounds = await popup.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('model-narrow.png'), animations: 'disabled' });
});

test('a chat sends an immediate follow-up only after the model change is saved', { tag: '@ui' }, async ({ page, request }) => {
  const original = await (await request.get('/api/workspace')).json();
  const models = ['first', 'second'].map(model => ({ provider: 'codex', model, displayName: model, supportedReasoningEfforts: [] }));
  const run = { id: 'a60', input: 'Read this', title: 'Review', summary: 'Ready', createdAt: new Date().toISOString(),
    mode: 'live', kind: 'answer', conversational: true, director: true, status: 'ready', sessionId: 'preserved',
    project: { name: 'Workspace' }, execution: models[0], events: [], interactions: [], checks: [], artifacts: [] };
  const state = { ...original, desktop: true, runs: [run], sessions: [], tasks: [], activity: [], workflows: [], modelCatalog: { models } };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/runs/a60/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/a60/history', route => route.fulfill({ json: [] }));
  const calls = [];
  await page.route('/api/runs/a60/model', async route => {
    calls.push(route.request().postDataJSON().model);
    return route.fulfill({ json: { ...run, nextExecution: models[1] } });
  });
  await page.route('/api/runs/a60/followup', route => {
    calls.push(route.request().postDataJSON().input);
    return route.fulfill({ json: run });
  });
  await page.goto('/chat/a60');
  await page.getByPlaceholder('Reply to Dispatch…').fill('Continue the review');
  await page.getByRole('button', { name: /Next turn model ·/ }).click();
  await page.getByLabel('Next turn model', { exact: true }).click();
  await page.getByRole('option', { name: 'second' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect.poll(() => calls).toEqual(['second', 'Continue the review']);
});

test('Home starts with the saved composer model and keeps one-off Auto choices local', { tag: '@ui' }, async ({ page, request }) => {
  const original = await (await request.get('/api/workspace')).json();
  const saved = { provider: 'codex', model: 'compact', effort: 'low' };
  const models = ['compact', 'regular'].map(model => ({ provider: 'codex', model, displayName: model,
    defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }));
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], sessions: [], activity: [], workflows: [],
    modelDefault: { provider: 'codex', model: 'regular', source: 'tier' }, modelCatalog: { models, allModels: models } };
  state.preferences.values['composer.model'] = saved;
  state.preferences.unset = state.preferences.unset.filter(key => key !== 'composer.model');
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  const choices = [];
  await page.route('/api/director/messages', route => {
    choices.push(route.request().postDataJSON().execution);
    return route.fulfill({ json: { message: 'Done' } });
  });
  await page.goto('/');
  const options = page.getByRole('button', { name: 'Options', exact: true });
  await expect(options).toHaveAttribute('title', /Composer default.*compact/);
  const draft = page.getByRole('textbox', { name: 'Request' });
  await draft.fill('Summarize the notes');
  await draft.press('Enter');
  await expect(draft).toHaveValue('');
  await options.click();
  await expect(page.getByRole('link', { name: 'Model defaults' })).toHaveAttribute('href', '/setup/integrations#models');
  await page.getByLabel('Model', { exact: true }).click();
  await page.getByRole('option', { name: /First tier · regular/ }).click();
  await page.keyboard.press('Escape');
  await draft.fill('Summarize the notes again');
  await draft.press('Enter');
  await expect.poll(() => choices).toEqual([saved, 'auto']);
  await page.reload();
  await expect(options).toHaveAttribute('title', /Composer default.*compact/);
});
