import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, shedOrigin, visit } from './devices-state.mjs';

const at = minute => `2026-01-02T09:0${minute}:00.000Z`, id = '20000000-0000-4000-8000-000000000001', requestId = '60000000-0000-4000-8000-000000000001';
const words = 'Skip the videos for now and copy only the **photos**. Tell me how much is left.';
const base = { ref: 'chat:shed.example.test:20000000-0000-4000-8000-0000000000aa', title: 'Copy the phone to the NAS', cli: 'claude', device: 'Shed', origin: shedOrigin, state: 'waiting' };
const message = { ...base, action: 'message', working: true, text: words, reason: 'The videos are what makes this slow. The photos alone would be done in about ten minutes.' };
const job = { ...base, action: 'retryJob', working: false, job: { id: requestId, name: 'Copy the photos' }, reason: 'The copy ended because the phone was locked. It is unlocked now.' };
const request = steer => ({ id: requestId, kind: 'steer', source: 'steer', status: 'pending', createdAt: at(2), questions: [{ id: 'steer', header: 'Another chat', question: steer.reason, options: [{ label: 'Send it' }, { label: 'Not now' }] }], steer });

async function open(page, api, steer, { refuse } = {}) {
  const sent = [], item = request(steer), run = { id, mode: 'live', kind: 'answer', director: true, conversational: true, title: 'How is the copy going?', input: 'How is the copy on Shed going?', status: 'implementing', provider: 'claude', sessionId: 'owner', projectId: 'home', project: { name: 'home' }, createdAt: at(1), interactions: [item], checks: [], artifacts: [], changedFiles: [], stats: {}, events: [{ id: 'a', kind: 'message', at: at(1), message: 'It copied 412 of 2,906 files. The videos come first.' }] };
  await openDevices(page, api, { devices: clientDevices({ servers: [shed], chats: [] }), shared: { state: 'local' }, desktop: { runs: [run] } });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 100\ndata: ${JSON.stringify(run)}\n\n` }));
  await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  const over = state => { item.status = 'answered'; steer.state = state; return { json: { ok: true } }; };
  await page.route(`/api/runs/${id}/steer`, route => { sent.push(route.request().postDataJSON()); return route.fulfill(refuse && sent.length === 1 ? { status: 502, json: { error: refuse } } : over('done')); });
  await page.route(`/api/runs/${id}/respond`, route => { sent.push(route.request().postDataJSON().answers); return route.fulfill(over('declined')); });
  await visit(page, `/chat/${id}`);
  await expect(page.locator('.reveal')).toHaveCount(0);
  return sent;
}
const fits = card => card.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth);

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 820 }, 'light']]) test(`A message for a chat on another device is read, changed and sent with one click (${size})`, { tag: '@ui' }, async ({ page, request: api }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  const sent = await open(page, api, { ...message }, { refuse: 'Could not reach shed.example.test.' }), card = page.getByRole('region', { name: 'Tell “Copy the phone to the NAS”', exact: true });
  await expect(card).toContainText('Shed'); await expect(card).toContainText('copy only the photos'); await expect(card).toContainText('This ends what it is doing');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`message-${size}.png`) }); expect(await fits(card)).toBe(true);
  await card.getByRole('button', { name: 'Edit' }).click(); await card.getByRole('textbox', { name: 'Message' }).fill('Only the photos.');
  await card.getByRole('button', { name: 'Send it' }).click(); await expect(page.getByText('Could not reach shed.example.test.')).toBeVisible();
  await expect(card.getByRole('textbox', { name: 'Message' })).toHaveValue('Only the photos.'); await card.getByRole('button', { name: 'Send it' }).click();
  const record = page.getByRole('region', { name: /· Sent$/ }); await expect(record).toContainText('Sent · Shed'); await expect(card).toHaveCount(0);
  await record.getByRole('button').click(); await expect(record).toContainText('The videos are what makes this slow');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`sent-${size}.png`) });
  expect(sent).toEqual([{ requestId, text: 'Only the photos.' }, { requestId, text: 'Only the photos.' }]);
});

test('A job there is tried again with one click, and a no is kept as one line', { tag: '@ui' }, async ({ page, request: api }, testInfo) => {
  const sent = await open(page, api, { ...job }), card = page.getByRole('region', { name: 'Try “Copy the photos” again', exact: true });
  await expect(card.getByRole('button', { name: 'Try it again' })).toBeVisible(); await expect(card.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('job.png') });
  await card.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('region', { name: /· Not now$/ })).toBeVisible(); expect(sent).toEqual([{ steer: 'Not now' }]);
});
