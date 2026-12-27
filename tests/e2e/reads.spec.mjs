import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, shedOrigin, visit } from './devices-state.mjs';

const at = minute => `2026-01-02T09:0${minute}:00.000Z`, id = '20000000-0000-4000-8000-000000000001', session = '40000000-0000-4000-8000-000000000001';
const parts = [{ n: 1, you: true, text: 'Edit dispatch so chats feel like one thing.' }, { n: 2, you: false, text: 'I drew **two rounds** of concepts.' }];
const base = { id, mode: 'live', kind: 'change', director: true, title: 'Carry on', input: 'What did we decide in the CLI session about dispatch v2?', status: 'ready', provider: 'claude', sessionId: 'owner', projectId: 'home', project: { name: 'home' }, createdAt: at(1), finishedAt: at(9), interactions: [], checks: [], artifacts: [],
  events: [{ id: 'a', kind: 'message', at: at(2), message: 'I will look it up.' }, { id: 'b', kind: 'message', at: at(8), message: 'You picked the first concept.' }] };

async function open(page, request, run) {
  await openDevices(page, request, { devices: clientDevices({ servers: [shed], chats: [] }), shared: { state: 'local' }, desktop: { runs: [run] } });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(run)}\n\n` }));
  await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  await visit(page, `/chat/${id}`);
  await expect(page.locator('.reveal')).toHaveCount(0);
}

test('What the agent read elsewhere is one line where it read it, and opens to the words', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const reads = [{ id: 'r1', at: at(4), ref: `cli:${session}`, kind: 'cli', cli: 'claude', title: 'Edit dispatch v2', device: 'Work laptop', parts, total: 14, count: 2 }, { id: 'r2', at: at(5), ref: `cli:shed.example.test:${session}`, kind: 'cli', cli: 'codex', title: 'Copy the photos', device: 'Shed', origin: shedOrigin, parts, total: 2, count: 2 }], opened = [];
  await page.route('/api/cli-sessions/*', route => { opened.push(route.request().method()); return route.fulfill({ status: 201, json: { id: 'tab-9' } }); });
  await open(page, request, { ...base, reads });
  const line = page.getByRole('region', { name: 'Read Edit dispatch v2' });
  await expect(line.getByRole('button').first()).toContainText('Read the CLI session “Edit dispatch v2”');
  const order = await page.evaluate(() => ['I will look it up.', 'Read the CLI session', 'You picked the first'].map(text => document.querySelector('.living-history').innerText.indexOf(text)));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await line.getByRole('button').first().click();
  await expect(line).toContainText('two rounds'); await expect(line).toContainText('2 of 14 messages');
  await page.getByRole('region', { name: 'Read Copy the photos' }).getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Open on Shed' })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('reads.png') });
  await line.getByRole('button', { name: 'Open the session' }).click();
  await expect(page).toHaveURL(/\/sessions/); expect(opened).toEqual(['POST']);
});

for (const [size, viewport] of [['wide', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 820 }]]) test(`A choice between conversations opens on the first click and is only chosen on the second (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const preview = (title, cli) => ({ ref: `cli:${session}`, kind: 'cli', cli, title, device: 'Work laptop', at: at(1), total: 14, parts }), sent = [];
  const options = [{ label: 'Edit dispatch v2', description: 'The concepts', preview: preview('Edit dispatch v2', 'claude') }, { label: 'Edit dispatch v2, second', description: 'The build', preview: preview('Second', 'codex') }];
  await page.setViewportSize(viewport);
  await page.route(`/api/runs/${id}/respond`, route => { sent.push(route.request().postDataJSON().answers); return route.fulfill({ json: base }); });
  await open(page, request, { ...base, status: 'implementing', finishedAt: null, interactions: [{ id: 'q', status: 'pending', kind: 'question', createdAt: at(9), questions: [{ id: 'which', question: 'Which one?', options }] }] });
  const first = page.getByRole('button', { name: /Edit dispatch v2 The concepts/ }), send = page.getByRole('button', { name: 'Send answer' });
  await first.click();
  await expect(page.getByText('two rounds').first()).toBeInViewport(); await expect(first).toHaveAttribute('aria-pressed', 'false'); await expect(send).toBeDisabled();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`which-${size}.png`) });
  await page.getByRole('button', { name: 'Choose this one' }).first().click();
  await expect(first).toHaveAttribute('aria-pressed', 'true'); await send.click();
  await expect.poll(() => sent).toEqual([{ which: 'Edit dispatch v2' }]);
});
