import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, sharedProfile, visit } from './devices-state.mjs';

const billing = { id: 'g1', name: 'Invoices', projectIds: ['billing'] }, other = { id: 'g2', name: 'Website', projectIds: [] };
const repeat = (id, fields) => ({ id, workspaceId: 'all', source: 'check', mode: 'observe', trigger: 'schedule', times: ['08:00'], prompt: `Check the nightly backup ${id}`, ...fields });
const finished = { id: 'j1', chat: 'home', runId: 'r1', name: 'Copy the photos', at: new Date().toISOString(), finishedAt: new Date().toISOString(), state: 'done' };

async function open(page, request, { desktop = {}, preferences = {}, shared = { state: 'local' }, servers = [] } = {}) {
  const sent = [], original = await (await request.get('/api/workspace')).json();
  const values = { ...original.preferences.values, ...preferences };
  const opened = await openDevices(page, request, { devices: clientDevices({ servers, chats: [] }), shared, desktop: { preferences: { ...original.preferences, values }, ...desktop } });
  await page.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); values[key] = value; return route.fulfill({ json: {} }); });
  await page.route('/api/director/messages', route => { sent.push(route.request().postData()); return route.abort(); });
  await visit(page, '/workflows');
  await expect(page.locator('.reveal')).toHaveCount(0);
  return { ...opened, sent, values };
}
const heading = page => page.getByRole('heading', { name: 'Start a workflow' });
const tile = (page, name) => page.getByRole('main').getByRole('button', { name, exact: true });
const request = page => page.getByLabel('Request', { exact: true });
const picture = (page, name) => page.screenshot({ animations: 'disabled', path: test.info().outputPath(`${name}.png`) });

for (const [size, viewport, colorScheme] of [['wide', { width: 1280, height: 860 }, 'dark'], ['middle', { width: 900, height: 860 }, 'light'], ['phone', { width: 390, height: 844 }, 'light']]) test(`Workflows with nothing in it is one start screen (${size})`, { tag: '@ui' }, async ({ page, request: api }) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await open(page, api);
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('group', { name: 'Examples' }).getByRole('button')).toHaveCount(6);
  await expect(page.getByRole('heading', { name: 'Repeats' })).toHaveCount(0);
  await page.getByText('Connections and signed webhooks').click();
  await expect(page.getByRole('link', { name: 'Manage connections' })).toBeVisible();
  expect(await page.getByRole('main').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await picture(page, `start-${size}`);
});

test('An example waits in a chat, another one takes its place, and nothing is sent', { tag: '@ui' }, async ({ page, request: api }) => {
  const { sent } = await open(page, api);
  await tile(page, 'Every morning').click();
  await expect(request(page)).toHaveValue(/^Every weekday at 8:30/);
  await page.goBack();
  await tile(page, 'When a site is down').click();
  await expect(request(page)).toHaveValue(/^Every 2 hours, check whether/);
  await request(page).fill('Water the plants');
  await page.goBack();
  await tile(page, 'At a set time').click();
  await expect(request(page)).toHaveValue(/^Water the plants\n\nTomorrow at 9:00/);
  await picture(page, 'draft');
  expect(sent).toEqual([]);
});

test('A project that is chosen stays chosen in the chat', { tag: '@ui' }, async ({ page, request: api }) => {
  const { sent, values } = await open(page, api, { preferences: { 'desktop.workspaces': [billing, other], 'desktop.scope': 'g1' } });
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('Invoices');
  await picture(page, 'project');
  await tile(page, 'When a job ends').click();
  await expect(request(page)).toHaveValue(/^Run the tests in the background/);
  expect(values['desktop.scope']).toBe('g1');
  await page.goBack();
  await tile(page, 'Say it in a chat').click();
  await expect(request(page)).toBeVisible();
  expect(sent).toEqual([]);
});

test('The dashed tile opens the editor by keyboard', { tag: '@ui' }, async ({ page, request: api }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, api);
  await tile(page, 'When a site is down').focus();
  await page.keyboard.press('Tab');
  await expect(tile(page, 'Set it up yourself')).toBeFocused();
  await picture(page, 'focus');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'New workflow' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(heading(page)).toBeVisible();
});

test('Finished work stays under the start screen', { tag: '@ui' }, async ({ page, request: api }) => {
  await open(page, api, { desktop: { jobs: [finished] } });
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Done', exact: true })).toContainText('Copy the photos');
  await picture(page, 'done');
});

test('A project without workflows of its own says so and leads back to all', { tag: '@ui' }, async ({ page, request: api }) => {
  await open(page, api, { desktop: { workflows: [repeat('one', { workspaceId: 'g2' })] }, preferences: { 'desktop.workspaces': [billing, other], 'desktop.scope': 'g1' } });
  await expect(page.getByText('Nothing repeats in Invoices.')).toBeVisible();
  await expect(heading(page)).toHaveCount(0);
  await picture(page, 'other-project');
  await page.getByRole('button', { name: 'Show all projects' }).click();
  await expect(page.getByText('Check the nightly backup one')).toBeVisible();
});

test('A search or filter without a match leads back to everything', { tag: '@ui' }, async ({ page, request: api }) => {
  const jobs = [{ ...finished, id: 'j2', state: 'running', finishedAt: undefined }];
  await open(page, api, { desktop: { jobs, workflows: [repeat('one')] } });
  const show = page.getByRole('group', { name: 'Show' }), search = page.getByLabel('Search workflows');
  await show.getByRole('button', { name: /^Now/ }).click();
  await search.fill('backup');
  await expect(page.getByText('No matching workflows.')).toBeVisible();
  await picture(page, 'no-match');
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByText('Copy the photos')).toBeVisible();
  await expect(page.getByText('Check the nightly backup one')).toBeVisible();
});

test('The start screen waits until the profile’s workflows are known', { tag: '@ui' }, async ({ page, request: api }) => {
  const { state } = await open(page, api, { shared: { ...sharedProfile, synced: false, workflows: [] } });
  await expect(page.getByRole('status', { name: 'Reading your workflows' })).toBeVisible();
  await expect(heading(page)).toHaveCount(0);
  Object.assign(state.shared, { synced: true, workflows: sharedProfile.workflows });
  await expect(page.getByRole('region', { name: 'Workflows on your other devices' })).toContainText('failed payments');
  await expect(heading(page)).toHaveCount(0);
});
