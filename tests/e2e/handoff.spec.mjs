import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, shedOrigin, visit } from './devices-state.mjs';

const at = minute => `2026-01-02T09:0${minute}:00.000Z`, id = '20000000-0000-4000-8000-000000000001', offerId = '50000000-0000-4000-8000-000000000001';
const run = { id, mode: 'live', kind: 'change', director: true, title: 'Ship the refund form', input: 'Build the iOS app too.', status: 'ready', provider: 'claude', sessionId: 'owner', projectId: 'billing', project: { name: 'billing' }, createdAt: at(1), finishedAt: at(9), interactions: [], checks: [], artifacts: [], events: [{ id: 'a', kind: 'message', at: at(2), message: 'This needs a Mac, so I wrote the job for one.' }] };
const offer = { id: offerId, runId: id, at: at(3), title: 'Build the iOS app', prompt: 'Build the iOS app and **report** what fails.', reason: 'Shed has Xcode. The same model carries on.', where: 'device', origin: shedOrigin, projectId: 'billing', execution: { provider: 'codex', model: 'gpt-6', effort: null }, state: 'offered' };

async function open(page, request, item, remote = 'example.com/team/mobile') {
  const sent = [], devices = clientDevices({ servers: [shed], chats: [] }), desktop = { runs: [run], handoffs: [item] };
  devices.self = { ...devices.self, repositories: { billing: remote } };
  await page.route(`/api/handoffs/${offerId}`, route => { const body = route.request().postDataJSON(); sent.push(body); if (body.action === 'send') Object.assign(item, { state: 'sent', execution: body.execution, progress: { name: 'Shed', status: 'working', href: `/shared/${offerId}` } }); return route.fulfill({ json: { ok: true } }); });
  await openDevices(page, request, { devices, shared: { state: 'local' }, desktop });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(run)}\n\n` }));
  await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  await visit(page, `/chat/${id}`);
  await expect(page.locator('.reveal')).toHaveCount(0);
  return sent;
}
const card = page => page.getByRole('region', { name: 'Hand this over' });

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 1000 }, 'dark'], ['phone', { width: 390, height: 900 }, 'light']]) test(`A hand-off says what is missing there and sends once that is settled (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  const sent = await open(page, request, { ...offer }), send = card(page).getByRole('button', { name: 'Clone it there and send' });
  await expect(card(page)).toContainText('Codex is not signed in on Shed.'); await expect(card(page)).toContainText('mobile is not on Shed yet.'); await expect(send).toBeDisabled();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`offer-${size}.png`) });
  expect(await card(page).evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await card(page).getByRole('button', { name: /^Use Claude/ }).click(); await send.click();
  const line = page.getByRole('region', { name: 'Handed over: Build the iOS app' });
  await expect(line).toContainText('Shed'); await expect(line).toContainText('Working'); await expect(card(page)).toHaveCount(0);
  expect(sent).toEqual([{ action: 'send', where: 'device', origin: shedOrigin, execution: { provider: 'claude', model: null, effort: null }, prompt: offer.prompt, clone: true }]);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`sent-${size}.png`) });
});

test('A device without dispatch gets one line to copy', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await open(page, request, { ...offer, where: 'elsewhere', origin: undefined, device: 'MacBook', execution: { provider: 'claude', model: 'opus' } });
  await expect(card(page)).toContainText('MacBook'); await expect(card(page).locator('.command-well')).toContainText("git clone 'https://example.com/team/mobile'");
  await expect(card(page).getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('elsewhere.png') });
  await card(page).getByRole('button', { name: /^Goes to/ }).click(); await page.getByRole('menuitem', { name: /^A new chat/ }).click();
  await expect(card(page).getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
});

test('The answer comes back to the chat that handed the work over', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const sent = await open(page, request, { ...offer, state: 'sent', execution: { provider: 'claude', model: 'opus' }, progress: { name: 'Shed', status: 'done', href: `/shared/${offerId}`, answer: 'It builds. **Two** warnings are left.' } }), line = page.getByRole('region', { name: 'Handed over: Build the iOS app' });
  await expect(line).toContainText('Two warnings are left.');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('answer.png') });
  await line.getByRole('button', { name: 'Carry on with this' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'return' }]);
});
