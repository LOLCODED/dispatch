import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, visit } from './devices-state.mjs';

const at = minute => new Date(Date.UTC(2026, 0, 2, 9, minute)).toISOString(), id = '20000000-0000-4000-8000-000000000001';
const run = { id, mode: 'live', kind: 'change', director: true, title: 'Rebuild the storage', input: 'Copy everything to the new drives.', status: 'ready', provider: 'claude', sessionId: 'owner', projectId: 'home', project: { name: 'home' }, createdAt: at(1), finishedAt: at(9), interactions: [], checks: [], artifacts: [],
  events: [{ id: 'a', kind: 'message', at: at(2), message: 'I am starting the copy.' }, { id: 'b', kind: 'message', at: at(8), message: 'It runs by itself now.' }] };
const job = (number, fields) => ({ id: `30000000-0000-4000-8000-0000000000${String(number).padStart(2, '0')}`, chat: 'home', runId: id, name: `Copy folder ${number}`, at: at(3), startedAt: at(3), state: 'running', ...fields });
const crowd = [job(1, { state: 'done', finishedAt: at(5) }), job(2, { progress: { done: 21, total: 24 }, minutesLeft: 6 }), job(3, { minutesLeft: 90 }), job(4), job(5, { state: 'waiting', after: 'x' }), job(6, { state: 'waiting' })];

async function open(page, request, jobs, { path = `/chat/${id}`, servers = [] } = {}) {
  const sent = [], state = { jobs };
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

test('The Running page finds jobs on every device', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const away = ({ ...shed, jobs: [job(30, { name: 'Nightly backup', chatTitle: 'Back up the photos' })] });
  await open(page, request, [...crowd, job(7, { state: 'failed', problem: 'It said nothing about why.' })], { path: '/running', servers: [away] });
  const main = page.getByRole('main'), rows = main.getByRole('listitem');
  await expect(rows).toHaveCount(7); await expect(rows.first()).toContainText('Copy folder 7');
  await expect(main.getByRole('region', { name: away.name })).toContainText('Back up the photos');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('running.png') });
  await main.getByRole('button', { name: /^Waiting 2/ }).click(); await expect(rows).toHaveCount(2);
  await main.getByRole('button', { name: /^Waiting 2/ }).click(); await main.getByRole('searchbox').or(main.getByLabel('Find a job')).first().fill('nightly'); await expect(rows).toHaveCount(1);
});
