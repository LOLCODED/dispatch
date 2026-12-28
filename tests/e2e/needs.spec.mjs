import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, shed, shedOrigin, visit } from './devices-state.mjs';

const now = Date.now(), ago = minutes => new Date(now - minutes * 60_000).toISOString(), uuid = digit => `30000000-0000-4000-8000-00000000000${digit}`;
const retry = { key: `chat:${uuid(1)}`, kind: 'chat', title: 'Ask for a reason when someone sends a refund', at: ago(48), run: uuid(1), provider: 'claude', why: 'The API was overloaded and did not answer after five tries.', fix: 'retry' };
const limit = { key: `chat:${uuid(2)}`, kind: 'chat', title: 'Round invoices once', at: ago(130), run: uuid(2), provider: 'codex', why: 'Codex reached its usage limit. Choose how to continue this task.', fix: 'switch', use: 'claude', until: new Date(now + 26 * 3_600_000).toISOString() };
const copy = { key: 'jobs:a:b', kind: 'job', title: 'Copy the phone to the NAS', chat: 'Move my photos off the phone', at: ago(9), run: uuid(3), provider: 'claude', why: '2 jobs failed. The phone was locked.', fix: 'retry', profile: 'p1', near: true };
const signedOut = { key: `chat:${uuid(4)}`, kind: 'chat', title: 'Build the reader for the tablet', at: ago(300), run: uuid(4), provider: 'codex', why: 'Run codex login in your terminal, then refresh.', fix: 'signIn', profile: 'p1', near: true };
const plan = { key: 'plan:1', kind: 'plan', title: 'Check the backup and 2 more', chat: 'Back up the photos', at: ago(700), run: uuid(5), provider: 'claude', why: 'It did not run when it should have.', fix: 'start' };
const stuck = { key: `chat:${uuid(6)}`, kind: 'chat', title: 'Merge the release branch', at: ago(1500), run: uuid(6), provider: 'claude', why: 'Repository setup failed. Inspect the setup output and saved commands.' };

async function open(page, api, { own = [], away = [], results } = {}) {
  const found = await openDevices(page, api, { devices: clientDevices({ servers: [{ ...shed, needs: { broken: away } }], chats: [] }), shared: { state: 'local' }, desktop: { needs: { broken: own } } }), { state } = found, sent = [];
  await page.route('/api/needs', route => {
    const input = route.request().postDataJSON(); sent.push(input);
    const keys = new Set(input.items.map(item => item.key)), answers = results?.(input) ?? input.items.map(({ key, origin }) => ({ key, origin, ok: true }));
    if (!answers.some(item => item.problem)) for (const list of [state.needs, state.devices.servers[0].needs]) list.broken = list.broken.filter(item => !keys.has(item.key));
    return route.fulfill({ json: { results: answers } });
  });
  await visit(page, '/');
  return { ...found, sent };
}
const card = page => page.locator('.needs-card'), fits = locator => locator.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth);

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 1000 }, 'dark'], ['phone', { width: 390, height: 844 }, 'light']]) test(`What failed here and on another device is one card, and all of it goes again with one click (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme }); const shot = name => page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`${name}-${size}.png`) });
  const { sent } = await open(page, request, { own: [retry, limit, plan, stuck], away: [copy, signedOut] });
  await expect(card(page)).toContainText('6 things failed while you were away'); await expect(card(page).getByRole('listitem')).toHaveCount(4); await expect(card(page).getByRole('listitem').first()).toContainText('The phone was locked');
  await expect(card(page).getByRole('listitem').first()).toContainText('Shed'); expect(await fits(card(page))).toBe(true); await expect(page.locator('.reveal')).toHaveCount(0); await shot('failed');
  await card(page).getByRole('button', { name: 'Show 2 more' }).click(); await expect(card(page).getByRole('listitem')).toHaveCount(6); await expect(card(page).getByRole('listitem', { name: '' }).last()).toContainText('Open'); await shot('all');
  await card(page).getByRole('listitem').first().getByRole('button', { name: 'Try again' }).click(); await expect(card(page)).toContainText('5 things failed'); await expect(card(page).getByRole('listitem').first()).toContainText('Trying again');
  expect(sent[0].items).toEqual([{ key: copy.key, origin: shedOrigin, profile: 'p1' }]);
  await card(page).getByRole('button', { name: 'Try all again' }).click(); await expect(card(page)).toContainText('2 things failed'); expect(sent[1].items.map(item => item.key)).toEqual([retry.key, limit.key, plan.key]); await shot('trying');
  await card(page).getByRole('button', { name: 'I have seen these' }).click(); await expect(card(page)).toHaveText('4 things are going again'); expect(sent[2].action).toBe('seen'); await shot('done');
});

test('One that cannot be tried again says why and keeps its button', { tag: '@ui' }, async ({ page, request }) => {
  await open(page, request, { away: [copy], results: ({ items }) => items.map(({ key, origin }) => ({ key, origin, problem: 'Shed does not answer right now.' })) });
  await card(page).getByRole('button', { name: 'Try again' }).click(); await expect(card(page).getByRole('alert')).toHaveText('Shed does not answer right now.'); await expect(card(page).getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('An agent on another device is signed in from here, and its chat goes on', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const { sent } = await open(page, request, { away: [signedOut] }), base = `/there/${new URL(shedOrigin).host}`; let state = 'login', started;
  await page.route(`${base}/api/providers/setup`, route => route.fulfill({ json: [{ id: 'codex', name: 'Codex', state, command: 'x', guide: 'https://example.com', folder: '~' }] }));
  await page.route(`${base}/api/terminals`, route => { started = route.request().postDataJSON(); return route.fulfill({ json: { id: 'login-1', name: 'Sign in', profile: 'codex', status: 'running' } }); });
  let finish; const over = new Promise(resolve => { finish = resolve; }), frame = { cols: 80, rows: 24, cursor: [1, 0], spans: [[0, 0, 'Open https://auth.example.com/device and enter ABCD-1234']] };
  await page.route(`${base}/api/terminals/login-1`, async route => { if (route.request().method() === 'POST') return route.fulfill({ json: { ok: true } }); await over; return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(frame)}\n\nevent: exit\ndata: {"exitCode":0}\n\n` }); });
  await card(page).getByRole('button', { name: 'Set up Codex' }).click(); const dialog = page.getByRole('dialog'); await expect(dialog).toContainText('Sign in to Codex'); await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('sign-in.png') });
  expect(started).toEqual({ profile: 'codex', access: 'standard', login: true }); state = 'ready'; finish(); await expect(dialog).toContainText('Codex is ready on Shed.'); await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(card(page)).toHaveText('It is going again'); expect(sent[0]).toMatchObject({ action: 'fix', items: [{ key: signedOut.key, origin: shedOrigin }] });
});

const lost = { key: 'missing:agent:codex:1', kind: 'agent', what: 'codex', name: 'Codex', at: ago(30), profile: 'p1' }, lostHere = { key: 'missing:connection:github:1', kind: 'connection', what: 'github', name: 'GitHub', at: ago(400) };
for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 844 }, 'light']]) test(`A sign-in that ran out on another device is said before it is needed (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  const devices = clientDevices({ servers: [{ ...shed, needs: { broken: [], missing: [lost] } }], chats: [] }); await openDevices(page, request, { devices, shared: { state: 'local' }, desktop: { needs: { broken: [], missing: [lostHere] } } });
  const sent = []; await page.route('/api/needs', route => { const input = route.request().postDataJSON(); sent.push(input); return route.fulfill({ json: { results: input.items.map(({ key, origin }) => ({ key, origin, ok: true })) } }); });
  await page.route(`/there/${new URL(shedOrigin).host}/api/providers/setup`, route => route.fulfill({ json: [{ id: 'codex', name: 'Codex', state: 'login', command: 'x', guide: 'https://example.com', folder: '~' }] })); await visit(page, '/');
  await expect(card(page).getByRole('listitem')).toHaveCount(2); await expect(card(page)).toContainText('Codex stopped working on Shed'); await expect(page.locator('.reveal')).toHaveCount(0); expect(await fits(card(page))).toBe(true); await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`missing-${size}.png`) });
  await card(page).getByRole('button', { name: 'Hide this about GitHub' }).click(); await expect(card(page).getByRole('listitem')).toHaveCount(1); expect(sent).toMatchObject([{ action: 'seen', items: [{ key: lostHere.key }] }]);
  await card(page).getByRole('button', { name: 'Set up Codex' }).click(); await expect(page.getByRole('dialog')).toContainText('Codex');
});

test('A chat offers to set up an agent on another device, and goes on once it works there', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const id = uuid(7), setup = { kind: 'agent', id: 'codex', name: 'Codex', reason: 'You wanted Codex to review this on Shed, and it is not signed in there.', device: 'Shed', origin: shedOrigin }, ask = { id: 'ask', status: 'pending', kind: 'setup', source: 'setup', createdAt: ago(1), questions: [{ id: 'setup', header: 'Set up', question: 'Set up?', options: [{ label: 'It works now' }, { label: 'Not now' }] }], setup };
  const run = { id, mode: 'live', kind: 'change', director: true, title: 'Review the reader', input: 'Let Codex on Shed review the reader.', status: 'implementing', provider: 'claude', sessionId: 'owner', checks: [], artifacts: [], changedFiles: [], stats: {}, projectId: 'home', project: { name: 'home' }, createdAt: ago(3), updatedAt: ago(1), attempt: 1, events: [], interactions: [ask] };
  await openDevices(page, request, { devices: clientDevices({ servers: [shed], chats: [] }), shared: { state: 'local' }, desktop: { runs: [run] } });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 100\ndata: ${JSON.stringify(run)}\n\n` })); await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  await page.route(`/there/${new URL(shedOrigin).host}/api/providers/setup`, route => route.fulfill({ json: [{ id: 'codex', name: 'Codex', state: 'ready', command: 'x', guide: 'https://example.com', folder: '~' }] }));
  let answered; await page.route(`/api/runs/${id}/respond`, route => { answered = route.request().postDataJSON(); Object.assign(ask, { status: 'answered', answers: answered.answers }); run.status = 'implementing'; return route.fulfill({ json: run }); });
  await visit(page, `/chat/${id}`); const offer = page.getByRole('region', { name: 'Set up Codex on Shed' }); await expect(offer.getByRole('button', { name: 'Set up Codex' })).toBeVisible(); await expect(page.locator('.reveal')).toHaveCount(0); await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('offer.png') });
  await offer.getByRole('button', { name: 'Set up Codex' }).click(); await expect(page.getByRole('region', { name: 'Set up Codex on Shed · Set up' })).toBeVisible(); expect(answered).toEqual({ requestId: 'ask', answers: { setup: 'It works now' } }); await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('offer-done.png') });
});

const team = { key: `ask:${uuid(8)}:r1`, kind: 'ask', title: 'Build the comic reader', at: ago(2), run: uuid(8), root: uuid(8), provider: 'codex', profile: 'p1', near: true, text: 'Which team should sign the app?', questions: [{ id: 'team', question: 'Which team should sign the app?', options: [{ label: 'Personal team (Recommended)', description: 'Free. The app has to be installed again every 7 days.' }, { label: 'Paid team' }] }] };
const look = { key: `ask:${uuid(9)}:r2`, kind: 'ask', title: 'Pick a look for the invoices', at: ago(12), run: uuid(9), root: uuid(9), provider: 'claude', text: 'Which of these looks do you like?' };
for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'dark'], ['phone', { width: 390, height: 844 }, 'light']]) test(`Another chat’s question is answered from the chat that is open (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme }); const id = uuid(7), shot = name => page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`${name}-${size}.png`) });
  const run = { id, mode: 'live', kind: 'change', director: true, title: 'Tidy the garage list', input: 'Sort the garage list.', status: 'ready', provider: 'claude', sessionId: 'owner', checks: [], artifacts: [], changedFiles: [], stats: {}, projectId: 'home', project: { name: 'home' }, createdAt: ago(9), interactions: [], events: [{ id: 'a', kind: 'message', at: ago(8), message: 'The list is sorted by shelf.' }] };
  const own = { ...look, key: `ask:${id}:r3`, run: id, root: id, title: 'This chat' }, { state } = await openDevices(page, request, { devices: clientDevices({ servers: [{ ...shed, needs: { broken: [], missing: [], asking: [team] } }], chats: [] }), shared: { state: 'local' }, desktop: { runs: [run], needs: { broken: [], missing: [], asking: [look, own] } } });
  await page.route(`/api/runs/${id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(run)}\n\n` })); await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  const sent = []; await page.route('/api/needs', route => { const input = route.request().postDataJSON(); sent.push(input); if (sent.length === 1) return route.fulfill({ json: { results: [{ key: team.key, origin: shedOrigin, problem: 'Shed does not answer right now.' }] } }); state.devices.servers[0].needs.asking = []; return route.fulfill({ json: { results: [{ key: team.key, origin: shedOrigin, ok: true }] } }); });
  await visit(page, `/chat/${id}`); const bar = page.getByRole('region', { name: 'Other chats that wait for you' }); await expect(bar).toContainText('2 other chats wait for you'); await expect(page.locator('.reveal')).toHaveCount(0); await shot('asking');
  await bar.getByRole('button', { name: /2 other chats/ }).click(); await expect(bar.getByRole('listitem')).toHaveCount(2); await expect(bar.getByRole('radio')).toHaveCount(0); expect(await fits(bar)).toBe(true);
  await bar.getByRole('button', { name: /Build the comic reader/ }).click(); expect(sent).toEqual([]); await expect(bar).toContainText('installed again every 7 days'); await shot('question');
  await bar.getByText('Personal team').click(); await bar.getByRole('button', { name: 'Send answer' }).click(); await expect(bar.getByRole('alert')).toHaveText('Shed does not answer right now.');
  await bar.getByRole('button', { name: 'Send answer' }).click(); await expect(bar).not.toContainText('comic reader'); expect(sent[1]).toMatchObject({ action: 'answer', items: [{ key: team.key, origin: shedOrigin, profile: 'p1', answers: { team: 'Personal team (Recommended)' } }] });
  await bar.getByRole('button', { name: /Pick a look/ }).click(); await expect(bar.getByRole('link', { name: 'Open the chat to answer' })).toHaveAttribute('href', `/chat/${look.run}`); await bar.getByRole('button', { name: 'Later' }).click(); await expect(bar).toHaveCount(0);
});
