import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, tested, visit } from './devices-state.mjs';

const at = minute => `2026-01-02T09:0${minute}:00.000Z`, id = '20000000-0000-4000-8000-000000000001';
const proofs = tested.map(item => `DISPATCH_PROOF: ${JSON.stringify(item)}`).join('\n'), quoted = 'What does DISPATCH_PROOF: {"scope":"change"} mean?';
const run = fields => ({ id, mode: 'live', kind: 'answer', director: true, title: 'Check the refund form', input: quoted, status: 'ready', provider: 'claude', sessionId: 'owner', projectId: 'billing', project: { name: 'billing' }, createdAt: at(1), finishedAt: at(5), events: [], interactions: [], checks: [], artifacts: [], ...fields });

async function opened(page, request, item) {
  await openDevices(page, request, { devices: clientDevices({ servers: [], chats: [] }), shared: { state: 'local' }, desktop: { runs: [item] } });
  await page.route(`/api/runs/${item.id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(item)}\n\n` }));
  await page.route(`/api/runs/${item.id}/history`, route => route.fulfill({ json: [] }));
  await visit(page, `/chat/${item.id}`);
}
const main = page => page.getByRole('main');

test('An old stored answer shows its results as a list, and what you typed stays as you typed it', { tag: '@ui' }, async ({ page, request }) => {
  const summary = `The form works.\n\n${proofs}\n\nDISPATCH_COMMIT: fix(refund): check the form`;
  await opened(page, request, run({ summary, events: [{ id: 1, kind: 'message', at: at(4), message: summary }] }));
  await expect(page.getByRole('region', { name: 'What was tested' })).toHaveCount(1);
  await expect(main(page).locator('.operator')).toHaveText(new RegExp(quoted.replace(/[{}?]/g, '\\$&')));
  await expect(main(page).locator('.assistant-message .message-author')).toHaveText('dispatch');
  await expect(main(page).locator('.assistant-message')).not.toContainText(/DISPATCH_|scenario|fix\(refund\)/);
});

test('An answer being written never shows a half-written line', { tag: '@ui' }, async ({ page, request }) => {
  await opened(page, request, run({ status: 'implementing', finishedAt: null, streamingMessage: `The form works.\n\n${proofs}\nDISPATCH_PROOF: {"scope":"change","scenario":"The rest of the` }));
  await expect(page.getByRole('region', { name: 'What was tested' }).getByRole('listitem')).toHaveCount(4);
  await expect(main(page).locator('.streaming-message')).toContainText('dispatch · writing');
  await expect(main(page).locator('.streaming-message')).not.toContainText(/DISPATCH_|scenario|The rest of the/);
});

test('A finished task with things left says its result once, then asks one question about the rest', { tag: '@ui' }, async ({ page, request }) => {
  const summary = `The refund form now asks for a reason.\n\nThe API stores it with the refund.\n\n${proofs}\n\nDISPATCH_REMAINING:\n- Try the form on a phone`;
  await opened(page, request, run({ kind: 'change', summary, remaining: { items: ['Try the form on a phone'], resolution: null }, baseSha: 'a', headSha: 'b', revision: 'c', workspace: '/work', branch: 'refund', attempt: 1 }));
  const summaryCard = page.locator('.decision-summary');
  await expect(summaryCard.getByRole('region', { name: 'Still to check' })).toContainText('Try the form on a phone');
  const row = await summaryCard.getByRole('region', { name: 'What was tested' }).getByRole('listitem').first().boundingBox();
  expect(row.height).toBeLessThan(50);
  const text = await summaryCard.innerText();
  await expect(page.getByRole('region', { name: 'Review result' })).toContainText('The refund form now asks for a reason.');
  expect(text).not.toContain('now asks for a reason');
  expect(text.indexOf('The API stores it')).toBeLessThan(text.indexOf('What was tested'));
  expect(text.indexOf('Still to check')).toBeLessThan(text.indexOf('This is finished, with a few things left.'));
  expect(text).not.toMatch(/DISPATCH_|scenario|isn’t built/);
  await expect(summaryCard.locator('.summary-actions').getByRole('button')).toHaveText(['Do them now', 'Save for later', 'Skip them']);
  await expect(summaryCard.locator('h2')).toHaveCount(0);
  await expect(page.locator('.chat-list').getByRole('button', { name: /^Settle / })).toHaveCount(1);
  const review = page.getByRole('region', { name: 'Review result' }), left = locator => locator.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().left; });
  expect(Math.abs(await left(review.getByRole('button', { name: 'Ask for changes' })) - await left(review.getByRole('heading')))).toBeLessThan(2);
  const settled = []; await page.route('/api/runs/*/remaining', route => { settled.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await summaryCard.getByRole('button', { name: 'Save for later' }).click(); await expect.poll(() => settled).toEqual([{ action: 'task' }]);
  await summaryCard.getByRole('button', { name: 'Skip them' }).click(); await expect.poll(() => settled).toEqual([{ action: 'task' }, { action: 'finish' }]);
  await summaryCard.getByRole('button', { name: 'Do them now' }).scrollIntoViewIfNeeded();
  if (process.env.QUIRK_SHOTS) { await expect(page.locator('.reveal')).toHaveCount(0); await page.screenshot({ path: `${process.env.QUIRK_SHOTS}/finished-with-things-left.png` }); }
});

test('An answer being written sits where it stays once it is done', { tag: '@ui' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await opened(page, request, run({ status: 'implementing', finishedAt: null, streamingMessage: 'The form works.' }));
  const left = async part => Math.round((await main(page).locator(part).first().boundingBox()).x), writing = await left('.streaming-message'), column = await left('.agent-pulse, .history-turn');
  expect(Math.abs(writing - column)).toBeLessThanOrEqual(2);
  expect(writing).toBeGreaterThan(300);
});
