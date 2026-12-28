import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, visit } from './devices-state.mjs';

const at = minute => new Date(Date.UTC(2026, 0, 2, 9, minute)).toISOString(), id = '20000000-0000-4000-8000-000000000001';
const run = { id, mode: 'live', kind: 'change', director: true, title: 'Rebuild the storage', input: 'Copy everything to the new drives.', status: 'ready', provider: 'claude', sessionId: 'owner', projectId: 'home', project: { name: 'home' }, createdAt: at(1), finishedAt: at(9), interactions: [], checks: [], artifacts: [],
  events: [{ id: 'a', kind: 'message', at: at(2), message: 'I am starting the copy.' }, { id: 'b', kind: 'message', at: at(8), message: 'It runs by itself now.' }] };
const job = (number, fields) => ({ id: `30000000-0000-4000-8000-0000000000${String(number).padStart(2, '0')}`, chat: 'home', runId: id, name: `Copy folder ${number}`, at: at(3), startedAt: at(3), state: 'running', ...fields });
const crowd = [job(1, { state: 'done', finishedAt: at(5) }), job(2, { progress: { done: 21, total: 24 }, minutesLeft: 6 }), job(3, { minutesLeft: 90 }), job(4), job(5, { state: 'waiting', after: 'x' }), job(6, { state: 'waiting' })];

async function open(page, request, jobs, { path = `/chat/${id}`, servers = [], more } = {}) {
  const sent = [], state = { jobs, ...more };
  await page.route('/api/jobs/*', route => {
    const one = jobs.find(item => route.request().url().includes(item.id));
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...one, command: 'rsync -a /old/ /new/', cwd: '/', log: 'photos/2024\nNo space left on device' } });
    const { action } = route.request().postDataJSON(); sent.push([one.name, action]);
    Object.assign(one, action === 'seen' ? { seen: true } : { state: action === 'retry' ? 'running' : 'stopped', problem: undefined });
    return route.fulfill({ json: { ok: true } });
  });
  await openDevices(page, request, { devices: clientDevices({ servers, chats: [] }), shared: { state: 'local' }, desktop: Object.assign(state, { runs: [run] }) });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(run)}\n\n` }));
  await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  await visit(page, path);
  await expect(page.locator('.reveal')).toHaveCount(0);
  return sent;
}
const strip = page => page.getByRole('region', { name: 'Background jobs', exact: true });

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 820 }, 'light']]) test(`Many jobs stay one line until they are opened (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await open(page, request, crowd);
  await expect(strip(page)).toContainText('3 running · 2 waiting');
  await expect(page.getByRole('region', { name: '6 background jobs' })).toHaveCount(1);
  expect((await strip(page).boundingBox()).height).toBeLessThan(60);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`chat-${size}.png`) });
  await strip(page).getByRole('button', { name: /3 running/ }).click();
  await expect(strip(page).getByRole('listitem')).toHaveCount(4);
  await expect(strip(page).getByRole('listitem').first()).toContainText('Copy folder 2'); await expect(strip(page).getByRole('listitem').first()).toContainText('21 of 24 · about 6 min left');
  await strip(page).getByRole('button', { name: 'Show 2 more' }).click();
  await expect(strip(page).getByRole('listitem')).toHaveCount(6);
  await strip(page).getByRole('button', { name: 'Show the log' }).first().click();
  await expect(strip(page)).toContainText('rsync -a /old/ /new/');
  expect(await strip(page).evaluate(element => element.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`strip-${size}.png`) });
});

test('Jobs with one purpose share a card where they began, and a failure takes over the line', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const group = 'Copy all folders', jobs = [job(1, { group, state: 'done', finishedAt: at(5), seen: true }), job(2, { group, progress: { done: 1, total: 4 } }), job(3, { group, state: 'failed', problem: 'No space left on device', finishedAt: at(6) })];
  const sent = await open(page, request, jobs), card = page.getByRole('region', { name: group });
  await expect(card).toContainText('1 of 3 done'); await expect(card.getByRole('listitem').first()).toContainText('No space left on device');
  const order = await page.evaluate(() => { const place = text => document.querySelector('.living-history').innerText.indexOf(text); return [place('I am starting the copy.'), place('Copy all folders'), place('It runs by itself now.')]; });
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await expect(strip(page)).toHaveAttribute('data-tone', 'bad'); await expect(strip(page)).toContainText('Copy folder 3 failed');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('group.png') });
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(strip(page)).toContainText('2 running'); expect(sent).toEqual([['Copy folder 3', 'retry']]);
  await card.getByRole('button', { name: 'Stop Copy folder 2' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['Copy folder 2', 'stop']);
});

const songs = [job(11, { name: 'Find the missing songs', progress: { done: 127, total: 297 }, minutesLeft: 27 }), job(12, { name: 'Swap in the right songs', state: 'waiting', after: job(11).id, at: at(4) })];
const plan = (number, fields) => ({ id: `p${number}`, chat: `c${number}`, runId: id, latestRunId: id, state: 'waiting', mode: 'start', reason: 'Then it is ready.', at: new Date(2030, 0, number, 10).toISOString(), steps: [{ name: `Go over the notes ${number}`, on: true }], ...fields });
const repeat = (number, fields) => ({ id: `w${number}`, workspaceId: 'all', source: 'check', mode: 'observe', trigger: 'schedule', times: ['08:00'], prompt: `Check the nightly backup ${number}`, ...fields });
const list = (page, name) => page.getByRole('main').getByRole('region', { name, exact: true });

for (const [size, viewport, colorScheme] of [['wide', { width: 1280, height: 1000 }, 'dark'], ['phone', { width: 390, height: 1100 }, 'light']]) test(`Workflows holds all work that goes on by itself (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  const away = { ...shed, jobs: [job(30, { name: 'Nightly backup', chatTitle: 'Back up the photos', minutesLeft: 90 })] }, parked = [plan(1, { chat: 'home', at: undefined, after: songs.map(item => item.id), steps: [{ name: 'Check the songs', on: true }, { name: 'Update the playlist', on: true }] }), plan(2), plan(3, { mode: 'remind' })];
  const sent = await open(page, request, [...songs, job(7, { state: 'failed', problem: 'No space left on device', finishedAt: at(6) })], { path: '/running', servers: [away], more: { parked, workflows: [repeat(1), repeat(2, { paused: true })] } });
  await expect(page.getByRole('main').getByRole('region').filter({ has: page.getByRole('heading', { level: 2 }) }).getByRole('heading', { level: 2 })).toHaveText(['Needs you', 'Now', 'Next', 'Repeats']);
  const now = list(page, 'Now'), steps = now.getByRole('list').getByRole('listitem').filter({ hasNot: page.getByRole('listitem') });
  await expect(now).toContainText('Step 1 of 3, about 27 min left');
  await expect(steps.nth(0)).toContainText('127 of 297'); await expect(steps.nth(1)).toContainText('When “Find the missing songs” is done');
  await expect(steps.nth(2)).toContainText('Check the songs and 1 more'); await expect(steps.nth(2)).toContainText('Claude Code does this in the chat when both background jobs are done');
  await expect(steps.nth(3)).toContainText('Nightly backup'); await expect(steps.nth(3)).toContainText(away.name);
  await expect(list(page, 'Next').getByRole('link')).toHaveCount(2); await expect(list(page, 'Repeats').getByRole('listitem')).toHaveCount(2);
  expect(await page.getByRole('main').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`workflows-${size}.png`), fullPage: true });
  await now.getByRole('button', { name: /^Hide the steps/ }).click(); await expect(now.getByText('127 of 297')).not.toBeInViewport();
  await list(page, 'Needs you').getByRole('button', { name: 'Try again' }).click();
  expect(sent).toEqual([['Copy folder 7', 'retry']]); await expect(list(page, 'Needs you')).toHaveCount(0);
});

test('A crowd of workflows stays in short lists that can be searched', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const many = Array.from({ length: 60 }, (_, index) => job(index + 10, { id: `j${index}`, name: `Copy folder ${index}`, ...(index < 30 ? { group: 'Copy all folders', state: index < 12 ? 'done' : 'running', finishedAt: index < 12 ? new Date().toISOString() : undefined } : {}) }));
  await open(page, request, many, { path: '/workflows', more: { parked: Array.from({ length: 25 }, (_, index) => plan(index + 1)), workflows: Array.from({ length: 14 }, (_, index) => repeat(index)) } });
  const now = list(page, 'Now'), show = page.getByRole('group', { name: 'Show' });
  await expect(now.getByRole('list').first().locator(':scope > li')).toHaveCount(10); await expect(now).toContainText('12 of 30 done');
  await expect(now.locator('.flow-steps').getByRole('listitem')).toHaveCount(6); await now.getByRole('button', { name: 'Show 24 more' }).click(); await expect(now.locator('.flow-steps').getByRole('listitem')).toHaveCount(30);
  await expect(list(page, 'Next').getByRole('link')).toHaveCount(10); await expect(list(page, 'Repeats').getByRole('listitem')).toHaveCount(10);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('crowd.png'), fullPage: true });
  await show.getByRole('button', { name: /^Next 25/ }).click(); await expect(now).toHaveCount(0);
  await show.getByRole('button', { name: 'All', exact: true }).click(); await page.getByLabel('Search workflows').fill('notes 25'); await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
});

test('Work watched on another device says where it is and offers no log and no second try', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await open(page, request, [job(1, { name: 'Copy the phone', watches: 'MacBook', away: true, progress: { done: 412, total: 2906 }, minutesLeft: 34, problem: 'MacBook does not answer now. Its last word is shown.' })]);
  await strip(page).getByRole('button', { name: /Copy the phone/ }).click(); const row = strip(page).getByRole('listitem');
  await expect(row).toContainText('On MacBook'); await expect(row).toContainText('412 of 2,906'); await expect(row.getByRole('button', { name: 'Stop watching Copy the phone' })).toBeVisible(); await expect(row.getByRole('button')).toHaveCount(1);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('watched.png') });
});
