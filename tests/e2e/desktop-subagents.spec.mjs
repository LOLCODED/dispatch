import { test, expect } from './fixtures.mjs';

const at = new Date().toISOString();
const base = { createdAt: at, mode: 'live', kind: 'change', provider: 'claude', execution: { provider: 'claude' }, sessionId: 'release', project: { name: 'Workspace' }, director: true, events: [], interactions: [], checks: [], artifacts: [] };
const step = (seq, fields) => ({ id: `s${seq}`, seq, at, turn: { attempt: 1, role: 'worker' }, ...fields });
const steps = [
  step(1, { kind: 'tool.call', callId: 'a', name: 'Agent', input: { description: 'Check browser support', prompt: 'List the browsers we support and test each one.' } }),
  step(2, { kind: 'agent.message', parentId: 'a', text: 'I will start with the **supported list**.' }),
  step(3, { kind: 'tool.call', callId: 'r', name: 'Read', parentId: 'a', input: { file_path: 'browsers.json' } }),
  step(4, { kind: 'tool.call', callId: 'g', name: 'Bash', parentId: 'a', input: { command: 'npm run browsers' } }),
  step(5, { kind: 'agent.message', parentId: 'a', text: 'All three browsers pass.' }),
  step(6, { kind: 'tool.call', callId: 'm', name: 'Read', input: { file_path: 'release.md' } }),
];
const agents = [
  { id: 'a', title: 'Check browser support', status: 'running', tool: 'Bash', toolCount: 2, provider: 'claude', model: 'claude-fable-5-2' },
  { id: 'b', title: 'Verify the upgrade path', status: 'waiting', toolCount: 0, provider: 'codex', model: 'gpt-6-luna', effort: 'high' },
  { id: 'c', parentId: 'b', title: 'Review migration scripts', status: 'completed', tool: 'Read', toolCount: 1 },
];

async function show(page, request, runs) {
  const original = await (await request.get('/api/workspace')).json();
  await page.route('/api/workspace', route => route.fulfill({ json: { ...original, desktop: true, runs, tasks: [], board: {}, sessions: [], workflows: [] } }));
  for (const run of runs) {
    await page.route(`/api/runs/${run.id}/history`, route => route.fulfill({ json: runs.filter(item => item.supersededBy === run.id) }));
    await page.route(`/api/runs/${run.id}/steps*`, route => route.fulfill({ json: { steps: run.stepCount ? steps : [], next: null, total: run.stepCount ?? 0 } }));
    // Keep the real EventSource. Each reconnect supplies the latest fixture snapshot.
    await page.route(`/api/runs/${run.id}/events`, route => route.fulfill({ contentType: 'text/event-stream', body: 'retry: 250\ndata: ' + JSON.stringify(run) + '\n\n' }));
  }
}

for (const [size, viewport, colorScheme] of [['wide', { width: 1440, height: 900 }, 'light'], ['phone', { width: 390, height: 820 }, 'dark']]) test(`A sub-chat opens beside the main chat, which stays (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const run = { ...base, id: 'aaa', title: 'Check the release', input: 'Check browser support and the upgrade path before release.', status: 'implementing', stepCount: 6, stepSummary: { total: 9, tools: 7 }, subagents: agents, events: [{ id: 'e', at, kind: 'message', message: 'I split this into two parts that can run at the same time.' }] };
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await show(page, request, [run]);
  await page.goto('/chat/aaa');
  const chat = page.getByLabel('Task conversation'), rows = chat.getByRole('list', { name: 'Sub-chats' });
  await expect(rows.getByRole('listitem')).toHaveCount(3);
  await expect(rows.getByRole('img', { name: 'Working' })).toBeVisible();
  await expect(chat.getByLabel('Work log')).not.toContainText('npm run browsers');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`main-${size}.png`) });
  await expect(rows.getByRole('listitem').nth(0)).toContainText('Fable 5.2'); await expect(rows.getByRole('listitem').nth(0).getByRole('img', { name: 'Claude Code' })).toBeVisible();
  await expect(rows.getByRole('listitem').nth(1)).toContainText('gpt-6-luna'); await expect(rows.getByRole('listitem').nth(1).getByRole('img', { name: 'Codex' })).toBeVisible();
  await expect(rows.getByRole('listitem').nth(2).locator('.sub-chat-using')).toHaveCount(0);
  await rows.getByRole('button', { name: /Check browser support/ }).click();
  const sub = page.getByRole('region', { name: 'Check browser support' });
  await expect(sub).toContainText('List the browsers we support');
  await expect(sub.locator('header')).toContainText('Claude Code · Fable 5.2');
  await expect(sub).toContainText('npm run browsers');
  await expect(sub).toContainText('All three browsers pass.');
  if (size === 'wide') await expect(chat).toBeVisible();
  const bar = page.getByRole('group', { name: 'Tiles' });
  await expect(bar).toHaveCount(1);
  await expect(page.locator('.run-heading').getByRole('group', { name: 'Tiles' })).toHaveCount(size === 'wide' ? 0 : 1);
  await expect(bar.getByRole('button', { name: 'Sub-chats' })).toHaveAttribute('aria-pressed', 'true');
  if (size === 'wide') {
    for (const button of await bar.getByRole('button').all()) await expect(button).toHaveText(/\w/);
    const fill = name => bar.getByRole('button', { name, exact: true }).locator('svg').evaluate(icon => getComputedStyle(icon).backgroundColor);
    expect(await fill('Chat')).not.toBe(await fill('Terminal'));
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`sub-${size}.png`) });
  await sub.getByRole('button', { name: 'All sub-chats' }).click();
  await expect(page.locator('.sub-chat-list').getByRole('listitem')).toHaveCount(3);
});

test('An open sub-chat keeps up while steps arrive faster than they load, and shows it is working', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const run = { ...base, id: 'aac', title: 'Check the release', input: 'Check it.', status: 'implementing', stepCount: 5, stepSummary: { total: 5, tools: 4 }, subagents: [agents[0]] };
  const said = seq => step(seq, { kind: 'agent.message', parentId: 'a', text: `Browser ${seq} passes.` }), all = [...steps.slice(0, 5), ...Array.from({ length: 200 }, (_, index) => said(index + 6))];
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, request, [run]);
  await page.route('/api/runs/aac/events', route => { run.stepCount += 3; route.fulfill({ contentType: 'text/event-stream', body: 'retry: 100\ndata: ' + JSON.stringify(run) + '\n\n' }); });
  await page.route('/api/runs/aac/steps*', async route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after')), upTo = run.stepCount;
    await new Promise(resolve => setTimeout(resolve, 700));
    await route.fulfill({ json: { steps: all.slice(after, upTo), next: null, total: upTo } }).catch(() => {});
  });
  await page.goto('/chat/aac');
  await page.getByLabel('Task conversation').getByRole('button', { name: /Check browser support/ }).click();
  const sub = page.getByRole('region', { name: 'Check browser support' });
  await expect(sub.getByRole('status', { name: 'Check browser support is working' })).toBeVisible();
  await expect(sub.getByText('Browser 30 passes.')).toHaveCount(1, { timeout: 15000 });
  await expect(sub.getByText('Browser 9 passes.')).toHaveCount(1);
  await expect(sub.getByRole('status')).toBeInViewport();
  await expect(page.locator('.tile-switcher').getByRole('button', { name: 'Sub-chats' })).toHaveText('Sub-chats');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('working.png') });
});

test('A chat is one page: an earlier turn leads to the latest, and its sub-chats stay in it', { tag: '@ui' }, async ({ page, request }) => {
  const first = { ...base, id: 'aa1', title: 'Check the release', input: 'Check the release.', status: 'interrupted', supersededBy: 'aa2', stepCount: 6, stepSummary: { total: 6, tools: 6 }, subagents: [{ ...agents[0], status: 'completed' }] };
  const next = { ...base, id: 'aa2', title: 'Check the release', input: 'keep going', status: 'implementing', previousRunId: 'aa1' };
  await show(page, request, [next, first]);
  await page.goto('/chat/aa1');
  await expect(page).toHaveURL(/\/chat\/aa2$/);
  const chat = page.getByLabel('Task conversation');
  await expect(chat).toContainText('Check the release.');
  await expect(chat).toContainText('keep going');
  await chat.getByRole('button', { name: /Check browser support/ }).click();
  await expect(page.getByRole('region', { name: 'Check browser support' })).toContainText('All three browsers pass.');
  await page.goto('/chat/aa1?turn');
  await page.getByRole('link', { name: 'Back to the chat' }).click();
  await expect(page).toHaveURL(/\/chat\/aa2$/);
});

test('Escape pauses a working agent, but first closes what is open, and Continue picks it up', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const working = { ...base, id: 'ac1', title: 'Set up the storage', input: 'Set up the storage.', status: 'implementing' }, calls = [];
  const stopped = { ...working, status: 'cancelled', finishedAt: at }, next = { ...working, id: 'ac2', input: 'Continue.', previousRunId: 'ac1' };
  let runs = [working], board = {};
  await page.setViewportSize({ width: 1200, height: 800 });
  await show(page, request, [working, next]);
  const original = await (await request.get('/api/workspace')).json();
  await page.route('/api/workspace', route => route.fulfill({ json: { ...original, desktop: true, runs, tasks: [], board, sessions: [], workflows: [] } }));
  await page.route('/api/runs/ac1/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'retry: 250\ndata: ' + JSON.stringify(runs.at(-1)) + '\n\n' }));
  await page.route('/api/board/items/ac1/*', route => {
    const action = new URL(route.request().url()).pathname.split('/').at(-1);
    calls.push(action);
    if (action === 'pause') { runs = [stopped]; board = { folders: [], items: { ac1: { pause: { runId: 'ac1', at, stoppedTurn: true } } } }; return route.fulfill({ json: { key: 'ac1' } }); }
    runs = [next, { ...stopped, supersededBy: 'ac2' }]; board = {};
    return route.fulfill({ json: { key: 'ac1', runId: 'ac2' } });
  });
  await page.goto('/chat/ac1');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Result', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Result', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(calls).toEqual([]);
  await page.getByLabel('Continue this ticket').press('Escape');
  await expect(page.locator('.paused-bar')).toContainText('Paused by you');
  await expect(page.locator('.run-state')).toContainText('Paused');
  await expect(page.getByRole('status', { name: 'Claude Code is working' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('paused-by-you.png') });
  await page.locator('.paused-bar').getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/chat\/ac2$/);
  expect(calls).toEqual(['pause', 'resume']);
});

for (const [size, viewport, colorScheme] of [['wide', { width: 1200, height: 800 }, 'dark'], ['phone', { width: 390, height: 820 }, 'light']]) test(`A chat paused by a restart keeps its page and offers Continue (${size})`, { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const said = 'I am moving the wall behind the plaza, which leaves room for a crowd.';
  const paused = { ...base, id: 'ab1', title: 'Redo the start', input: 'Can we redo the start?', status: 'interrupted', events: [{ id: 'e', at, kind: 'message', message: said }, { id: 'i', at, kind: 'interrupted', message: 'Paused when dispatch restarted.' }], summary: said };
  const next = { ...base, id: 'ab2', title: 'Redo the start', input: 'Continue.', status: 'implementing', previousRunId: 'ab1' }, sent = [];
  await page.setViewportSize(viewport); await page.emulateMedia({ colorScheme });
  await show(page, request, [paused]);
  await page.route('/api/runs/ab1/followup', route => { sent.push(route.request().postDataJSON().input); route.fulfill({ status: 201, json: next }); });
  await page.goto('/chat/ab1');
  const chat = page.getByLabel('Task conversation');
  await expect(chat).toContainText('Can we redo the start?');
  await expect(chat).toContainText('room for a crowd');
  await expect(page.locator('.paused-bar')).toContainText('Paused when dispatch restarted');
  await expect(page.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`paused-${size}.png`) });
  await expect(page.getByPlaceholder('Or say what to do instead…')).toBeVisible();
  await page.locator('.paused-bar').getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/chat\/ab2$/);
  expect(sent).toEqual(['Continue.']);
});

test('Finished sub-chats are one line that opens, and one that failed stays in sight', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const helpers = states => states.map((status, index) => ({ id: `h${index}`, title: `Helper ${index + 1}`, status, toolCount: 1, provider: 'claude', model: 'claude-haiku-5-5' }));
  const run = { ...base, id: 'aad', title: 'Find a workstation', input: 'Find a workstation.', status: 'implementing', subagents: helpers(['completed', 'completed', 'running']) };
  await show(page, request, [run]);
  await page.goto('/chat/aad');
  const chat = page.getByLabel('Task conversation'), rows = chat.locator('.sub-chats:not([inert] *) li');
  await expect(rows).toHaveCount(3);
  const starts = () => page.evaluate(() => document.getAnimations().filter(item => item.effect.getTiming().iterations === Infinity).map(item => item.startTime));
  await expect.poll(async () => { const all = await starts(); return all.length > 4 && all.every(start => start === 0); }).toBe(true);
  run.subagents = helpers(['completed', 'completed', 'completed']);
  const line = chat.getByRole('button', { name: '3 sub-chats, all done' });
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(rows).toHaveCount(0); await expect.poll(() => chat.locator('.work-fold').evaluate(fold => fold.offsetHeight)).toBe(0);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('folded.png') });
  await line.click(); await expect(rows).toHaveCount(3);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('opened.png') });
  await line.click();
  run.subagents = helpers(['completed', 'failed', 'completed']);
  await expect(chat.getByRole('button', { name: '2 of 3 sub-chats done' })).toBeVisible();
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('Helper 2');
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('failed.png') });
});

test('Work sits between the messages where it happened, and an older turn loads its steps only when asked', { tag: '@ui' }, async ({ page, request }) => {
  const time = second => new Date(Date.UTC(2026, 0, 2, 0, 0, second)).toISOString(), said = (id, second, message) => ({ id, at: time(second), kind: 'message', message });
  const events = [said('m1', 2, 'I will look first.'), said('m2', 6, 'Found it.')], marks = [{ at: time(3), count: 1 }, { at: time(7), count: 1 }];
  const made = (id, more) => ({ ...base, id, title: 'Find the bug', input: 'Find the bug', kind: 'answer', status: 'ready', finishedAt: time(9), createdAt: time(0), stepCount: 4, stepSummary: { total: 4, tools: 2, marks }, events, ...more });
  const ran = [['1', 3, 'npm test', 'one failed'], ['2', 7, 'npm run fix', 'fixed']].flatMap(([callId, second, command, output], index) => [
    { ...step(index * 2 + 1, { kind: 'tool.call', callId, name: 'Bash', input: { command } }), at: time(second) }, { ...step(index * 2 + 2, { kind: 'tool.result', callId, output, isError: index === 0 }), at: time(second + 1) }]);
  await show(page, request, [made('abb', { previousRunId: 'abe' }), made('abe', { supersededBy: 'abb' })]);
  let asked = 0;
  for (const id of ['abb', 'abe']) await page.route(`/api/runs/${id}/steps*`, route => { if (id === 'abe') asked++; return route.fulfill({ json: { steps: ran, next: null, total: 4 } }); });
  await page.goto('/chat/abb');
  const older = page.locator('#turn-abe'), latest = page.locator('#turn-abb');
  await expect(latest.locator('.timeline')).toHaveText(/look first.*1 command, 1 failed along the way.*Found it.*1 command, done/s);
  await expect(older.locator('.timeline')).toHaveText(/look first.*1 step.*Found it.*1 step/s);
  expect(asked).toBe(0);
  await older.getByRole('button', { name: '1 step' }).last().click();
  await expect(older.locator('.work-shell')).toContainText('npm run fix');
  await expect(older.locator('.work-shell')).toHaveCount(1);
});
