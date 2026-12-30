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
  await expect(summaryCard.getByRole('region', { name: 'Not done yet' })).toContainText('Try the form on a phone');
  const row = await summaryCard.getByRole('region', { name: 'What was tested' }).getByRole('listitem').first().boundingBox();
  expect(row.height).toBeLessThan(50);
  const text = await summaryCard.innerText();
  await expect(page.getByRole('region', { name: 'Review result' })).toContainText('The refund form now asks for a reason.');
  expect(text).not.toContain('now asks for a reason');
  expect(text.indexOf('The API stores it')).toBeLessThan(text.indexOf('What was tested'));
  expect(text.indexOf('Not done yet')).toBeLessThan(text.indexOf('This is finished, with a few things left.'));
  expect(text).not.toMatch(/DISPATCH_|scenario|isn’t built/);
  await expect(summaryCard.locator('.summary-actions').getByRole('button')).toHaveText(['Do them now', 'Save for later', 'Skip them']);
  await expect(summaryCard.locator('h2')).toHaveCount(0);
  await expect(page.locator('.chat-list').getByRole('button', { name: /^More for / })).toHaveCount(1);
  const review = page.getByRole('region', { name: 'Review result' }), left = locator => locator.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().left; });
  expect(Math.abs(await left(review.getByRole('button', { name: 'Ask for changes' })) - await left(review.getByRole('heading')))).toBeLessThan(2);
  const settled = []; await page.route('/api/runs/*/remaining', route => { settled.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await summaryCard.getByRole('button', { name: 'Save for later' }).click(); await expect.poll(() => settled).toEqual([{ action: 'task' }]);
  await summaryCard.getByRole('button', { name: 'Skip them' }).click(); await expect.poll(() => settled).toEqual([{ action: 'task' }, { action: 'finish' }]);
  await summaryCard.getByRole('button', { name: 'Do them now' }).scrollIntoViewIfNeeded();
  if (process.env.QUIRK_SHOTS) { await expect(page.locator('.reveal')).toHaveCount(0); await page.screenshot({ path: `${process.env.QUIRK_SHOTS}/finished-with-things-left.png` }); }
});

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 820 }, 'light']]) test(`What only you can do is your turn, never work to save for an agent (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const yours = { items: ['Play it on a phone and say how the jump feels'] }, summary = `The jump is higher.\n\n${proofs}\n\nDISPATCH_YOURS:\n- ${yours.items[0]}`;
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await opened(page, request, run({ kind: 'change', summary, yours, baseSha: 'a', headSha: 'b', revision: 'c', workspace: '/work', branch: 'jump', attempt: 1 }));
  const card = page.locator('.decision-summary');
  await expect(card.getByRole('region', { name: 'Your turn' }).getByRole('listitem')).toHaveText(yours.items);
  await expect(card.getByRole('button', { name: /Do them now|Save for later|Skip them|Mark done|Later/ })).toHaveCount(0);
  await expect(card.getByText(/things left/)).toHaveCount(0);
  await expect(page.locator('.run-state')).toContainText('Your turn');
  await expect(page.locator('.run-composer textarea')).toHaveAttribute('placeholder', 'Say how it went, or ask for a change…');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('.reveal')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath(`your-turn-${size}.png`), animations: 'disabled' });
});

test('An answer being written sits where it stays once it is done', { tag: '@ui' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await opened(page, request, run({ status: 'implementing', finishedAt: null, streamingMessage: 'The form works.' }));
  const left = async part => Math.round((await main(page).locator(part).first().boundingBox()).x), writing = await left('.streaming-message'), column = await left('.agent-pulse, .history-turn');
  expect(Math.abs(writing - column)).toBeLessThanOrEqual(2);
  expect(writing).toBeGreaterThan(300);
});

const replied = '20000000-0000-4000-8000-000000000002', long = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of the answer.`).join('\n\n');
async function answering(page, request, answer) {
  const first = run({ input: 'Check the refund form', conversational: true, ownerAccess: true, readOnly: false, summary: answer, events: [{ id: 1, kind: 'message', at: at(4), message: answer }] });
  const next = { ...first, id: replied, previousRunId: id, input: 'And the reason field?', status: 'implementing', finishedAt: null, summary: '', createdAt: at(5), events: [] };
  await opened(page, request, first);
  await openDevices(page, request, { devices: clientDevices({ chats: [] }), shared: { state: 'local' }, desktop: { runs: [first] } });
  await page.route(`/api/runs/${id}/followup`, route => route.fulfill({ json: next }));
  await page.route(`/api/runs/${replied}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(next)}\n\n` }));
  await page.route(`/api/runs/${replied}/history`, async route => { await new Promise(done => setTimeout(done, 1500)); await route.fulfill({ json: [first] }); });
  await visit(page, `/chat/${id}`);
}
const watchPage = page => page.evaluate(() => {
  const seen = window.seen = { tops: [], shifts: [], loading: 0, turns: 9 }, area = document.querySelector('.conversation');
  document.querySelector('.run-page').marked = document.querySelector('.history-turn').marked = true;
  const look = () => {
    seen.tops.push(Math.round(area.scrollTop)); seen.turns = Math.min(seen.turns, document.querySelectorAll('.history-turn').length); seen.loading += document.querySelector('.skeleton-page') ? 1 : 0;
    const sent = document.querySelectorAll('.history-turn .operator')[1]; if (sent) seen.shifts.push(Math.round(new DOMMatrix(getComputedStyle(sent).transform).m42));
    requestAnimationFrame(look);
  };
  look();
});

for (const [size, answer] of [['short', 'The form works.'], ['long', long]]) test(`A reply moves up into a ${size} chat, and nothing on the page starts over`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await answering(page, request, answer);
  await expect(main(page).getByRole('button', { name: /^Runs on This computer/ })).toBeEnabled();
  await expect(main(page)).not.toContainText(/read.only/i);
  await page.getByPlaceholder('Reply to dispatch…').fill('And the reason field?');
  await watchPage(page);
  await page.getByPlaceholder('Reply to dispatch…').press('Enter');
  await expect(page).toHaveURL(new RegExp(replied));
  await expect(main(page).locator('.operator')).toHaveCount(2);
  await page.waitForTimeout(120);
  await page.screenshot({ path: testInfo.outputPath(`${size}-moving.png`) });
  await page.waitForTimeout(900);
  await page.screenshot({ path: testInfo.outputPath(`${size}-settled.png`) });
  const seen = await page.evaluate(() => ({ ...window.seen, kept: Boolean(document.querySelector('.run-page').marked && document.querySelector('.history-turn').marked), gap: (area => area.scrollHeight - area.clientHeight - area.scrollTop)(document.querySelector('.conversation')) }));
  expect(seen).toMatchObject({ kept: true, loading: 0, turns: 1 });
  expect(seen.gap).toBeLessThan(2);
  const path = size === 'long' ? seen.tops : seen.shifts;
  expect(new Set(path).size).toBeGreaterThan(4);
  const picker = main(page).getByRole('button', { name: /^Runs on This computer/ });
  await expect(picker).toBeDisabled();
  await expect(main(page).locator('.run-composer textarea')).toBeFocused();
  await expect(picker).toHaveAttribute('title', /once this answer is done/);
});

test('Only a chat opened for questions says it is read only', { tag: '@ui' }, async ({ page, request }) => {
  await opened(page, request, run({ summary: 'The form works.', conversational: true, ownerAccess: false }));
  await expect(main(page).getByText('Read only', { exact: true })).toBeVisible();
});

test('A result that ends on a question asks it, with what was made for it in sight', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const asks = 'Which look do you want: A, B or a mix?', looks = { id: 'looks', name: 'looks.html', extension: '.html', mimeType: 'text/html', size: 400, source: 'shown', check: 'Shown by the agent', caption: 'Two looks', capturedAt: at(3) };
  const summary = `Two looks are ready in the page above.\n\n- **A. Glass:** clear on a phone.\n- **B. Print:** loud.\n\n**${asks}** I will write your pick down, then ask before building.\n\nDISPATCH_REMAINING:\n- Read the store rules before publishing.`;
  await page.route(`/api/runs/${id}/artifacts/looks*`, route => route.fulfill({ contentType: 'text/html', body: `<button onclick="parent.postMessage({dispatch:'shown',type:'answer',text:'A. Glass'},'*')">Pick A</button><script>parent.postMessage({dispatch:'shown',type:'ready'},'*')</script>` }));
  await opened(page, request, run({ kind: 'change', summary, artifacts: [looks], remaining: { items: ['Read the store rules before publishing.'], resolution: null, asks }, baseSha: 'a', headSha: 'b', revision: 'c', workspace: '/work', branch: 'looks', attempt: 1 }));
  const card = page.locator('.decision-summary');
  await expect(card.getByRole('heading', { name: asks })).toBeVisible();
  await expect(page.locator('.run-state')).toContainText('Needs decision');
  await expect(card.getByText(/This is finished/)).toHaveCount(0);
  await expect(card.getByRole('button', { name: /Do them now|Save for later|Skip them|Later/ })).toHaveCount(0);
  await expect(card.getByRole('region', { name: 'Not done yet' })).toContainText('Read the store rules');
  await card.locator('iframe.shown-page').contentFrame().getByRole('button', { name: 'Pick A' }).click();
  await expect(page.locator('.run-composer textarea')).toHaveValue('A. Glass');
  await expect(page.locator('.reveal')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('asks.png'), animations: 'disabled' });
});

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 820 }, 'light']]) test(`What was saved for later stays in the chat and can be started from it (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const items = ['Add the sounds', 'Try it on a phone'], saved = run({ kind: 'change', summary: `The form asks for a reason.\n\nDISPATCH_REMAINING:\n${items.map(item => `- ${item}`).join('\n')}`, remaining: { items, resolution: 'task', taskId: 'task-1' }, workspace: '/work', branch: 'refund', attempt: 1 });
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await opened(page, request, saved);
  const original = await (await request.get('/api/workspace')).json(), task = { id: 'task-1', projectId: saved.projectId, kind: 'change', title: 'Build the work left over', input: 'x', sourceRunId: saved.id, createdAt: saved.createdAt };
  await page.unroute('/api/workspace');
  await page.route('/api/workspace', route => route.fulfill({ json: { ...original, desktop: true, runs: [saved], tasks: [task], board: {}, sessions: [], workflows: [] } }));
  const started = []; await page.route('/api/tasks/task-1/start', route => { started.push(true); return route.fulfill({ status: 201, json: saved }); });
  await page.reload();
  const note = page.getByRole('region', { name: 'Saved for later' });
  await expect(note.getByRole('listitem')).toHaveText(items);
  await expect(page.getByRole('region', { name: 'Not done yet' })).toHaveCount(0);
  await expect(page.locator('.reveal')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`saved-${size}.png`) });
  await note.getByRole('button', { name: 'Start in a new chat' }).click(); await expect.poll(() => started.length).toBe(1);
  await note.getByRole('button', { name: 'Open in Work' }).click(); await expect(page).toHaveURL(/task=task-1#tasks$/);
});

test('A chat waiting for a decision opens at its end, also when a picture arrives late', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const lines = Array.from({ length: 60 }, (_, line) => `Finding ${line} about the form.`).join('\n\n'), svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500"><rect width="600" height="500" fill="teal"/></svg>';
  const picture = { id: 'pic', name: 'form.svg', extension: '.png', mimeType: 'image/png', size: 400, source: 'shown', check: 'Shown by the agent', caption: 'The form', capturedAt: at(3) };
  await page.route(`/api/runs/${id}/artifacts/pic*`, async route => { await new Promise(resolve => setTimeout(resolve, 800)); return route.fulfill({ contentType: 'image/svg+xml', body: svg }); });
  await opened(page, request, run({ kind: 'change', summary: `${lines}\n\n**Which form do you want: A or B?**`, artifacts: [picture], remaining: { items: ['Try it'], resolution: null, asks: 'Which form do you want: A or B?' }, baseSha: 'a', headSha: 'b', revision: 'c', workspace: '/work', branch: 'form', attempt: 1 }));
  await expect(page.locator('.decision-summary')).toBeVisible();
  const gap = () => page.evaluate(() => { let node = document.querySelector('.decision-summary'); while (node && !(node.scrollHeight > node.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement; return node ? Math.round(node.scrollHeight - node.clientHeight - node.scrollTop) : -1; });
  await page.waitForTimeout(1500);
  await expect.poll(gap).toBeLessThan(4); expect(await gap()).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath('at-end.png') });
});

test('A reply can turn AFK on and change what the next turn may touch', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const item = run({ kind: 'change', summary: 'Done.', access: 'worktrees', baseSha: 'a', headSha: 'b', workspace: '/work', branch: 'form', attempt: 1 }), sent = [];
  await page.route(`/api/runs/${id}/turn`, route => { const patch = route.request().postDataJSON(); sent.push(patch); Object.assign(item, 'access' in patch ? { nextAccess: patch.access } : patch); return route.fulfill({ json: item }); });
  await opened(page, request, item);
  const box = page.locator('.run-composer'), access = box.getByRole('button', { name: /^Worker access/ }), afk = box.getByRole('button', { name: /^AFK/ });
  await expect(access).toHaveAccessibleName('Worker access · Worktrees only');
  await access.click(); await page.screenshot({ path: testInfo.outputPath('access.png'), animations: 'disabled' });
  await page.getByRole('menuitem', { name: /^Full access/ }).click();
  await expect(access).toHaveAccessibleName('Worker access · Full access');
  await afk.click(); await expect(afk).toHaveAttribute('aria-pressed', 'true');
  expect(sent).toEqual([{ access: 'full' }, { afk: true }]);
  await page.screenshot({ path: testInfo.outputPath('reply.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.screenshot({ path: testInfo.outputPath('collapsed.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
});

const approval = { id: 'ask-1', kind: 'question', source: 'access', status: 'pending', createdAt: at(2), approval: { kind: 'command', title: 'Run this command?', text: 'npm install left-pad', reason: 'The form needs it.' },
  questions: [{ id: 'access', header: 'Permission', question: 'Run this command?', options: [{ label: 'Allow', description: 'This time only.' }, { label: 'Deny', description: 'Keep working without it.' }] }] };

test('A step that needs a yes shows the command and waits in the chat', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const item = run({ kind: 'answer', status: 'implementing', finishedAt: null, access: 'ask', ownerAccess: true, interactions: [approval] }), sent = [];
  await page.route(`/api/runs/${id}/respond`, route => { sent.push(route.request().postDataJSON()); item.interactions = [{ ...approval, status: 'answered' }]; return route.fulfill({ json: item }); });
  await opened(page, request, item);
  const card = page.getByRole('region', { name: 'Run this command?' });
  await expect(card).toContainText('npm install left-pad'); await expect(page.getByText('The form needs it.')).toBeVisible();
  await expect(page.locator('.reveal')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('approval.png'), animations: 'disabled' });
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(card).toHaveCount(0); expect(sent).toEqual([{ requestId: 'ask-1', answers: { access: 'Allow' } }]);
});

test('A step that changes a file fits a phone, with its wider choice', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 750 });
  const edit = { ...approval, approval: { kind: 'edit', title: 'Change src/components/forms/refund-request-form-with-a-long-name.jsx?', text: 'const reason = form.reason;\n'.repeat(40), reason: '' }, questions: [{ ...approval.questions[0], options: [approval.questions[0].options[0], { label: 'Allow all edits in this chat', description: 'Stop asking.' }, approval.questions[0].options[1]] }] };
  await opened(page, request, run({ kind: 'answer', status: 'implementing', finishedAt: null, access: 'ask', ownerAccess: true, interactions: [edit] }));
  await expect(page.getByRole('button', { name: 'Allow all edits in this chat' })).toBeInViewport(); await expect(page.getByRole('button', { name: 'Deny' })).toBeInViewport();
  await expect(page.locator('.reveal')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('approval-phone.png'), animations: 'disabled' });
});

test('Answering a question keeps the chat at its end', { tag: '@ui' }, async ({ page, request }) => {
  const lines = Array.from({ length: 90 }, (_, line) => `Finding ${line} about the form.`).join('\n\n'), question = { id: 'q1', status: 'pending', kind: 'question', createdAt: at(2), questions: [{ id: 'form', header: 'Form', question: 'Which form do you want?', options: [{ label: 'The short one', description: 'Fewer fields.' }, { label: 'The long one', description: 'All fields.' }] }] };
  const item = run({ kind: 'change', status: 'implementing', summary: '', events: [{ id: 'm', at: at(1), kind: 'message', message: lines }], interactions: [question], baseSha: 'a', headSha: 'b', workspace: '/work', branch: 'form', attempt: 1 });
  await page.route(`/api/runs/${id}/respond`, route => { Object.assign(question, { status: 'answered', answeredAt: at(3) }); return route.fulfill({ json: item }); });
  await opened(page, request, item);
  await expect(page.locator('.decision-summary')).toBeVisible();
  await page.getByText('The short one').click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.locator('.decision-summary')).toHaveCount(0);
  await expect(page.getByText('Finding 89 about the form.')).toBeInViewport();
});
