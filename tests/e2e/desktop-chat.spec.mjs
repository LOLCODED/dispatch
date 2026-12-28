import { test, expect } from './fixtures.mjs';

async function desktop(page, request) {
  const original = await (await request.get('/api/workspace')).json();
  const state = { ...original, desktop: true, runs: [], tasks: [], messages: [], board: {}, sessions: [], activity: [], workflows: [] };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route(/\/api\/director\/messages\/\d+$/, route => {
    const id = route.request().url().split('/').at(-1);
    return route.fulfill({ json: state.messages.find(message => message.id === id) });
  });
  return state;
}

async function setUp(page, type) {
  await page.getByRole('button', { name: 'Set it up yourself' }).click();
  await page.getByRole('combobox', { name: 'Workflow type' }).click();
  await page.getByRole('option', { name: type, exact: true }).click();
}

test('Home opens the document picker and preserves the draft across removal and reselection', { tag: '@ui' }, async ({ page, request }) => {
  await desktop(page, request);
  const sends = [];
  await page.route('/api/director/messages', route => {
    sends.push(route.request().method());
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  const draft = page.getByRole('textbox', { name: 'Request' });
  await draft.fill('Compare these documents');
  const attach = async files => {
    const opened = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /^Attach documents/ }).click();
    const picker = await opened;
    expect(picker.isMultiple()).toBe(true);
    await picker.setFiles(files);
  };
  const notes = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes') };
  await attach([notes, { name: 'plan.md', mimeType: 'text/markdown', buffer: Buffer.from('# Plan') }]);
  const documents = page.getByRole('list', { name: 'Attached documents' });
  const remove = documents.getByRole('button', { name: 'Remove notes.txt' });
  await expect(documents.getByRole('listitem')).toHaveCount(2);
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(documents).toContainText('plan.md');
  await attach([notes]);
  await expect(remove).toBeVisible();
  await expect(documents.getByRole('listitem')).toHaveCount(2);
  await expect(draft).toHaveValue('Compare these documents');
  expect(sends).toEqual([]);
});

test('Home opens a full chat, keeps its turns above the composer and leaves CLI empty', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await desktop(page, request);
  state.chatActions = false;
  const calls = [];
  const make = (id, input, summary, previousRunId) => ({ id, input, title: input, summary, previousRunId,
    createdAt: new Date().toISOString(), mode: 'live', kind: 'answer', status: 'ready', provider: 'codex',
    project: { name: 'Workspace' }, sessionId: 'conversation', director: true, events: [], interactions: [], checks: [], artifacts: [] });
  const first = make('a11', 'Compare the two build reports', 'Both builds passed. The second finished in half the time.');
  const second = make('a12', 'Which step changed?', 'The dependency cache was reused.', first.id);
  const runs = [first, second];
  await page.route('/api/director/messages', route => {
    calls.push(route.request().postDataJSON().kind);
    state.runs = [first];
    return route.fulfill({ json: { id: first.id, kind: first.kind } });
  });
  await page.route('/api/runs/a11/followup', route => {
    state.runs = [second, { ...first, supersededBy: second.id }];
    return route.fulfill({ json: second });
  });
  for (const run of runs) {
    await page.route('/api/runs/' + run.id + '/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
    await page.route('/api/runs/' + run.id + '/history', route => route.fulfill({ json: run.previousRunId ? [first] : [] }));
  }
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Request' });
  await input.fill(first.input);
  await input.press('Enter');
  await expect(page).toHaveURL(/\/chat\/a11$/);
  await expect(page.getByLabel('Conversation history')).toContainText(first.summary);
  await expect(page.getByText('Conversation and activity')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open in CLI' })).toHaveCount(0);
  await expect(page.locator('.chat-row [aria-current=page]')).toHaveCount(1);
  const reply = page.getByPlaceholder('Reply to dispatch…');
  await reply.fill(second.input);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/a12$/);
  await expect(page.getByRole('region', { name: 'Action preview' })).toHaveCount(0);
  expect(calls).toEqual(['auto']);
  await page.reload();
  const history = page.getByLabel('Conversation history');
  await expect(history).toContainText(first.summary);
  await expect(history).toContainText(second.summary);
  await expect(history).not.toContainText('Historical evidence');
  await expect(page.getByRole('link', { name: 'Open turn 1' })).toHaveAttribute('href', '/chat/a11?turn');
  await expect(page.getByText('Ready for review', { exact: true })).toHaveCount(0);
  await expect(reply).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('chat-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 820 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(reply).toBeInViewport();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('chat-narrow-dark.png') });
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await expect(page.getByText('Open a terminal')).toBeVisible();
  await expect(page.locator('.session-tab')).toHaveCount(0);
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  await page.route('/api/director/messages', route => route.fulfill({ json: { id: 'a11', kind: 'change' } }));
  await input.fill('Fix the slow build step');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/chat\/a11$/);
});

function actionPlan(token, count = 1) {
  return {
    message: 'Workspace · ' + count + ' unpublished drafts.',
    rows: Array.from({ length: count }, (_, i) => ({ title: 'Draft ' + (i + 1), state: 'Unpublished' })),
    preview: { token, connector: 'Editor', connectionId: 'docs', itemsLabel: 'Matching drafts',
      confirmLabel: 'Archive ' + count + (count === 1 ? ' draft' : ' drafts') },
  };
}

test('Chat enables only the requested permission, then separately confirms and reports partial results', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await desktop(page, request), requests = [];
  const run = { id: 'b00', input: 'Archive my unpublished drafts', title: 'Review drafts', summary: 'The earlier lookup failed.',
    createdAt: new Date().toISOString(), mode: 'live', kind: 'answer', status: 'ready', project: { name: 'Workspace' },
    director: true, sessionId: 'owner', events: [], interactions: [], checks: [], artifacts: [] };
  state.runs = [run];
  state.chatActions = true;
  await page.route('/api/runs/b00/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/b00/history', route => route.fulfill({ json: [] }));
  const initial = actionPlan('permission', 5);
  initial.preview.permission = 'Archive drafts';
  initial.preview.permissionScope = 'Release team';
  await page.route('/api/director/messages', route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.kind === 'matchAction') return route.fulfill({ json: { label: 'Preview archiving' } });
    return route.fulfill({ json: initial });
  });
  let allow;
  const gate = new Promise(resolve => { allow = resolve; });
  await page.route('/api/director/actions', async route => {
    const action = route.request().postDataJSON();
    requests.push(action);
    if (action.operation === 'enable') {
      await gate;
      return route.fulfill({ json: actionPlan('confirmed', 5) });
    }
    return route.fulfill({ json: { completed: true, confirmed: 4, total: 5, message: 'Archived 4 of 5 drafts.',
      failures: [{ title: 'Draft 3', reason: 'The draft changed.' }] } });
  });
  await page.goto('/chat/b00');
  await page.getByRole('button', { name: 'Preview archiving' }).click();
  await expect(page.getByText(/5 unpublished drafts/)).toBeVisible();
  const preview = page.getByRole('region', { name: 'Action preview' });
  await expect(preview.getByRole('link')).toHaveCount(0);
  const enable = preview.getByRole('button', { name: 'Enable “Archive drafts”' });
  await expect(enable).toHaveAccessibleDescription(/Editor · Release team/);
  await preview.getByText('Matching drafts (5)').click();
  await expect(preview.getByRole('listitem')).toHaveCount(4);
  await preview.getByRole('button', { name: 'Next page' }).click();
  await expect(preview.getByText('Draft 5')).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('action-preview.png') });
  expect(requests).toEqual(['matchAction', 'previewAction'].map(kind => ({ input: run.input, kind, projectId: 'auto' })));
  await enable.dblclick();
  await expect(enable).toBeDisabled();
  await expect(preview.getByRole('button', { name: 'Dismiss preview' })).toBeDisabled();
  allow();
  const confirm = preview.getByRole('button', { name: 'Archive 5 drafts' });
  await expect(confirm).toBeEnabled();
  expect(requests.slice(2)).toEqual([{ token: 'permission', operation: 'enable' }]);
  await confirm.click();
  await expect(page.getByText('Archived 4 of 5 drafts.')).toBeVisible();
  await expect(page.getByText('The draft changed.')).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh preview' })).toHaveCount(0);
  expect(requests.slice(3)).toEqual([{ token: 'confirmed', operation: 'confirm' }]);
  await page.getByRole('button', { name: 'Dismiss preview' }).click();
  await expect(page.getByRole('button', { name: 'Preview archiving' })).toBeVisible();
});

test('Home requires a fresh preview and another confirmation after a stale action', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await desktop(page, request);
  state.chatActions = true;
  const actions = [];
  await page.route('/api/director/messages', route => route.fulfill({ json: actionPlan('old', 2) }));
  await page.route('/api/director/actions', route => {
    const action = route.request().postDataJSON();
    actions.push(action);
    if (action.operation === 'refresh') return route.fulfill({ json: actionPlan('fresh') });
    if (action.token === 'old') return route.fulfill({ status: 409, json: { error: 'The selection changed.' } });
    return route.fulfill({ json: { completed: true, confirmed: 1, total: 1, message: 'Archived 1 draft.', failures: [] } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Request' }).fill('Archive my unpublished drafts');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Archive 2 drafts' }).click();
  await expect(page.getByRole('alert')).toHaveText('The selection changed.');
  await expect(page.getByRole('button', { name: /^Archive \d/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  const confirm = page.getByRole('button', { name: 'Archive 1 draft' });
  await expect(confirm).toBeInViewport();
  expect(actions).toEqual([{ operation: 'confirm', token: 'old' }, { operation: 'refresh', token: 'old' }]);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('action-confirm-narrow-dark.png') });
  await confirm.click();
  await expect(page.getByText('Archived 1 draft.')).toBeVisible();
  expect(actions.slice(2)).toEqual([{ operation: 'confirm', token: 'fresh' }]);
});

test('an expired action can only repeat the original lookup until the new selection is confirmed', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.chatActions = true;
  const input = 'Archive my unpublished drafts';
  const reads = [], writes = [];
  await page.route('/api/director/messages', route => {
    reads.push(route.request().postDataJSON());
    return route.fulfill({ json: actionPlan('token' + reads.length, reads.length) });
  });
  await page.route('/api/director/actions', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: 'This preview expired or was already used.' } });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Request' }).fill(input);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Archive 1 draft' }).click();
  await expect(page.getByRole('alert')).toContainText('expired');
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  await expect(page.getByRole('button', { name: 'Archive 2 drafts' })).toBeVisible();
  expect(reads[1]).toMatchObject({ input, kind: 'previewAction', connectionId: 'docs' });
  expect(writes).toEqual([{ operation: 'confirm', token: 'token1' }]);
});

test('Chat asks for a connection, handles a non-actionable response, then sends unrelated replies normally', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), actions = [], followups = [];
  state.chatActions = true;
  const run = { id: 'c11', input: 'Review drafts', title: 'Review', summary: 'Two are still unpublished.',
    createdAt: new Date().toISOString(), mode: 'live', kind: 'answer', status: 'ready', project: { name: 'Workspace' },
    director: true, sessionId: 'owner', events: [], interactions: [], checks: [], artifacts: [] };
  state.runs = [run];
  await page.route('/api/runs/c11/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/c11/history', route => route.fulfill({ json: [] }));
  await page.route('/api/director/messages', route => {
    const body = route.request().postDataJSON();
    actions.push(body);
    if (body.kind === 'matchAction') return route.fulfill({ json: {} });
    if (body.input === 'Why?') return route.fulfill({ json: { matched: false } });
    if (!body.connectionId) return route.fulfill({ status: 409, json: { error: 'Choose a connection',
      question: { kind: 'connection', candidates: [{ id: 'docs', name: 'Documentation' }] } } });
    return route.fulfill({ json: { message: 'There are no drafts to archive.', preview: {}, rows: [] } });
  });
  await page.route('/api/runs/c11/followup', route => {
    followups.push(route.request().postDataJSON());
    return route.fulfill({ json: run });
  });
  await page.goto('/chat/c11');
  const input = page.getByPlaceholder('Reply to dispatch…');
  const send = page.getByRole('button', { name: 'Continue', exact: true });
  await input.fill('Archive drafts');
  await send.click();
  await page.getByRole('button', { name: 'Documentation' }).click();
  await expect(page.getByText('There are no drafts to archive.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Archive/ })).toHaveCount(0);
  expect(followups).toEqual([]);
  expect(actions.at(-1)).toEqual({ input: 'Archive drafts', kind: 'previewAction', connectionId: 'docs', projectId: 'auto' });
  await input.fill('Why?');
  await send.click();
  await expect.poll(() => followups).toEqual([{ input: 'Why?' }]);
});

test('Home continues a read-only conversation until New topic', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), paths = [];
  state.preferences.values['composer.afterDispatch'] = 'stay';
  state.chatActions = true;
  await page.route(/\/api\/(director\/messages|runs\/[^/]+\/followup)$/, route => {
    const { input, kind } = route.request().postDataJSON();
    if (kind === 'previewAction') {
      paths.push(kind);
      return route.fulfill({ json: input === 'Archive drafts' ? actionPlan('drafts') : { matched: false } });
    }
    paths.push(new URL(route.request().url()).pathname);
    const run = { id: String(paths.length), mode: 'live', title: input, project: { name: 'Example' },
      status: 'ready', kind: 'answer', resumable: true, createdAt: new Date().toISOString() };
    state.runs.unshift(run);
    state.messages.unshift({ id: run.id, question: input, answer: 'A direct reply ' + run.id, provider: 'codex' });
    return route.fulfill({ json: run });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Request' });
  await input.fill('What changed?');
  await input.press('Shift+Enter');
  await expect(input).toHaveValue('What changed?\n');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', '/chat/1');
  await input.fill('Archive drafts');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Archive 1 draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss preview' }).click();
  await input.fill('Why?');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 4')).toBeVisible();
  await page.getByRole('button', { name: 'New topic' }).click();
  await input.fill('Tell me about another project');
  await input.press('Enter');
  await expect(page.getByText('A direct reply 5')).toBeVisible();
  expect(paths).toEqual(['/api/director/messages', 'previewAction', 'previewAction', '/api/runs/1/followup', '/api/director/messages']);
});

test('Review sends only visible questions and keeps a failed submission retryable', { tag: '@tasks' }, async ({ page, request }) => {
  const state = await desktop(page, request), sent = [];
  state.tasks = ['Review release', 'Review CI', 'Other question', 'Review later'].map((title, i) => ({
    id: String(i), title, kind: i === 3 ? 'change' : 'answer', createdAt: new Date().toISOString(),
  }));
  await page.route(/\/api\/tasks\/\d+\/start$/, route => {
    const id = new URL(route.request().url()).pathname.split('/')[3];
    sent.push({ id, review: route.request().postDataJSON().review });
    if (id === '1') return route.fulfill({ status: 409, json: { error: 'Task changed' } });
    state.tasks = state.tasks.filter(task => task.id !== id);
    return route.fulfill({ json: { id } });
  });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'New chat', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Work', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Search work')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Work', exact: true }).getByRole('link', { name: '4 Saved' }).click();
  await page.getByLabel('Search work').fill('Review');
  await page.getByRole('button', { name: 'Review 2 on this page' }).click();
  await expect(page.getByText('Review CI — Task changed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review Review CI' })).toBeEnabled();
  expect(sent.sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: '0', review: true }, { id: '1', review: true }]);
});

test('Home keeps the active reply, supports dictating a draft and opens workspace workflows', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.projects = [{ id: 'aa', name: 'Dashboard' }, { id: 'bb', name: 'Service' }];
  state.messages = [{ id: 'aaa', question: 'Earlier question', answer: 'Earlier answer', provider: 'codex' }];
  state.runs = [{ id: 'aaa', mode: 'live', status: 'ready', title: 'Earlier question', kind: 'answer', projectId: 'aa',
    project: { name: 'Dashboard' }, excerpt: 'Review verdict', createdAt: new Date().toISOString() }];
  await page.addInitScript(() => {
    let finish;
    window.webkit = { messageHandlers: { dictation: { postMessage: async ({ action }) => {
      if (action === 'start') return new Promise(resolve => { finish = resolve; });
      finish('check this');
    } } } };
  });
  await page.goto('/');
  await expect(page.getByText('Recent conversation')).toHaveCount(0);
  await expect(page.getByText('Earlier answer')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Work', exact: true }).getByRole('link', { name: /Done/ }).click();
  await expect(page.getByText('Review verdict')).toBeVisible();
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  const draft = page.getByLabel('Request', { exact: true });
  await draft.fill('Please');
  await page.getByRole('button', { name: 'Dictate on this Mac' }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await expect(draft).toHaveValue('Please check this');
  await page.getByRole('link', { name: 'Workflows' }).click();
  await expect(page.getByRole('heading', { name: 'Start a workflow' })).toBeVisible();
  await expect(page.getByLabel('Project', { exact: true })).toHaveCount(0);
});

test('New tab supports keyboard launch, native history, searchable folders and opening beside', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), starts = [];
  state.projects = [{ id: 'aa', name: 'Store' }, { id: 'bb', name: 'Service' }];
  await page.route('/api/terminals/profiles', route => route.fulfill({ json: {
    codex: { state: 'ready' }, claude: { state: 'ready' }, grok: { state: 'native' }, cursor: { state: 'connect' },
    shell: { state: 'ready' }, opencode: { state: 'missing' }, pi: { state: 'missing' },
  } }));
  await page.route('/api/terminals', route => {
    const data = route.request().postDataJSON();
    starts.push(data);
    if (data.profile === 'grok') return route.fulfill({ status: 400, json: { error: 'CLI unavailable' } });
    const session = { ...data, id: String(starts.length), name: 'Example', status: 'running', activity: 'Running' };
    state.sessions.push(session);
    return route.fulfill({ json: session });
  });
  await page.route(/\/api\/terminals\/\d+$/, route => route.fulfill(route.request().method() === 'GET' ?
    { contentType: 'text/event-stream', body: ': attached\n\n' } : { json: {} }));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await expect(page.locator('.new-tab')).toHaveText('New tab');
  await page.screenshot({ path: test.info().outputPath('launcher-empty.png') });
  const dialog = page.getByRole('dialog', { name: /New (tab|panel)/ });
  const menu = page.locator('.start-tiles');
  await expect(menu.getByRole('button', { name: 'Shell' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('launcher.png') });
  await menu.getByRole('button', { name: 'Claude Code' }).click();
  await expect(page.getByRole('application', { name: 'claude terminal' })).toBeFocused();
  await page.getByRole('button', { name: 'New panel' }).click();
  await expect(dialog).toHaveAccessibleName('New panel');
  await dialog.getByRole('radio', { name: 'Codex' }).check();
  await dialog.getByLabel('Terminal access').click();
  await page.getByRole('option', { name: 'Full access' }).click();
  await expect(dialog.getByText('CLI history')).toHaveCount(0);
  await dialog.getByLabel('Working folder').click();
  await page.getByLabel('Find a folder').fill('serv');
  await page.getByLabel('Find a folder').press('Enter');
  await expect(dialog.getByLabel('Terminal access')).toHaveText('CLI defaults');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByText('CLI history').click();
  await expect(page.getByRole('application')).toHaveCount(2);
  await expect(page.locator('.session-tab')).toHaveCount(1);
  await expect(page.locator('.session-tab')).toContainText('Claude Code, Codex');
  expect(starts).toEqual([
    { projectId: '', profile: 'claude', access: 'standard', history: false },
    { projectId: 'bb', profile: 'codex', access: 'standard', history: true },
  ]);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.getByRole('separator', { name: 'Pane size' })).toHaveAttribute('aria-orientation', 'horizontal');
  await page.screenshot({ path: test.info().outputPath('panels-mobile.png') });
  await page.keyboard.press('Meta+t');
  await expect(menu.getByRole('button', { name: 'Grok Build' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('launcher-mobile.png') });
  await menu.getByRole('button', { name: 'More options' }).click();
  await dialog.getByText('Grok').click();
  await expect(dialog.getByLabel('Terminal access')).toHaveCount(0);
  await dialog.getByText('Start session').click();
  await expect(dialog.getByRole('alert')).toHaveText('CLI unavailable');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('application')).toHaveCount(2);
});

test('Dragging plus chooses a new panel edge and honors click focus and hidden outlines', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), stopped = [];
  state.preferences.values['runs.tileFocus'] = 'click';
  state.preferences.values['runs.tileStroke'] = 'off';
  state.preferences.unset = state.preferences.unset.filter(key => !['runs.tileFocus','runs.tileStroke'].includes(key));
  state.sessions = [{ id: 'a', name: 'Server', profile: 'shell', status: 'running', activity: 'Running' }];
  await page.route('/api/terminals/profiles', route => route.fulfill({ json: { shell: { state: 'ready' } } }));
  await page.route('/api/terminals', route => {
    const session = { id: 'b', name: 'Tests', profile: 'shell', status: 'running', activity: 'Quiet' };
    state.sessions.push(session);
    return route.fulfill({ json: session });
  });
  await page.route(/\/api\/terminals\/[ab]$/, route => {
    const id = route.request().url().at(-1);
    if (route.request().method() === 'GET') return route.fulfill({
      contentType: 'text/event-stream', body: 'data: {"spans":[[0,0,"' + (id === 'a' ? 'Server ready' : 'Running tests') + '"]],"hidden":true}\n\n',
    });
    if (route.request().postDataJSON().close) {
      stopped.push(id);
      state.sessions = state.sessions.filter(s => s.id !== id);
    }
    return route.fulfill({ json: {} });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  const area = page.locator('.session-panes');
  const plus = page.getByRole('button', { name: 'New panel' });
  await plus.dragTo(area, { targetPosition: { x: 22, y: 160 } });
  const dialog = page.getByRole('dialog', { name: 'New panel' });
  await dialog.getByRole('button', { name: 'Start session' }).click();
  const screens = page.getByRole('application');
  await expect(screens.first()).toContainText('Running tests');
  await expect(screens.last()).toContainText('Server ready');
  await expect(area).toHaveClass(/no-stroke/);
  await screens.first().click();
  await screens.last().hover();
  await expect(screens.first()).toBeFocused();
  await screens.last().click();
  await expect(page.locator('[data-pane-id="a"]')).toHaveAttribute('data-focused', 'true');
  await page.screenshot({ path: test.info().outputPath('panels-dark.png') });
  await page.getByRole('button', { name: 'Close tab · Server' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Tests (shell), Server (shell)');
  await page.getByRole('button', { name: 'Keep running' }).click();
  expect(stopped).toEqual([]);
  await page.getByRole('button', { name: 'End session · Tests (shell)' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
  await expect(screens).toHaveCount(1);
  await expect(screens.first()).toContainText('Server ready');
  expect(stopped).toEqual(['b']);
});

test('Session connections isolate sign-in from normal launches and tracked providers', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), writes = [];
  state.projects = [{ id: 'aa', name: 'Service' }];
  const catalog = { shell: { state: 'ready' }, codex: { state: 'login' },
    cursor: { state: 'connect', unified: true }, pi: { state: 'missing' } };
  await page.route('/api/terminals/profiles', route => {
    if (route.request().method() === 'POST') {
      const data = route.request().postDataJSON();
      writes.push(data);
      if (data.profile === 'cursor') catalog.cursor.state = 'native';
    }
    return route.fulfill({ json: catalog });
  });
  await page.route('/api/providers', route => { writes.push('provider change'); return route.abort(); });
  await page.route('/api/terminals', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 'abc' } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await page.getByRole('button', { name: 'More options' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: 'Shell' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /Codex/ })).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: /Pi/ })).toHaveCount(0);
  await dialog.getByText('More providers').click();
  await expect(dialog.getByRole('link', { name: /Pi/ })).toHaveAttribute('href', 'https://pi.dev/');
  await dialog.getByRole('button', { name: /Grok Build . Cursor.*Connect/ }).click();
  await expect(dialog.getByRole('radio', { name: /Grok Build . Cursor/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Refresh providers' }).click();
  await expect(dialog.getByRole('radio', { name: /Grok Build . Cursor/ })).toBeFocused();
  await dialog.getByRole('button', { name: /Codex.*Sign in/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{ profile: 'cursor' }, { refresh: true }, { profile: 'codex', access: 'standard', login: true }]);
});

test('Session tabs rename inline and only end a live process after confirmation', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), writes = [];
  state.sessions = [
    { id: 'a', name: 'Server', profile: 'shell', status: 'running', activity: 'Quiet' },
    { id: 'b', name: 'Review', profile: 'codex', status: 'running', activity: 'Running' },
    { id: 'c', name: 'Tests', profile: 'shell', status: 'exited', activity: 'Completed' },
  ];
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    state.preferences.values[key] = value;
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/terminals\/[abc]$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' });
    const id = route.request().url().split('/').at(-1), data = route.request().postDataJSON();
    if (!data.rows) writes.push({ id, ...data });
    if (data.name) state.sessions.find(s => s.id === id).name = data.name;
    if (data.close) state.sessions = state.sessions.filter(s => s.id !== id);
    return route.fulfill({ json: { ok: true } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  const tab = id => page.locator('[data-session-tab="' + id + '"] button[aria-pressed]');
  const input = page.getByRole('textbox', { name: 'Tab name' });
  await tab('a').dblclick();
  await expect(input).toBeFocused();
  await page.keyboard.type('Local server');
  await page.screenshot({ path: test.info().outputPath('tab-rename.png') });
  await input.press('Enter');
  await expect(tab('a')).toContainText('Local server');
  await expect.poll(() => state.preferences.values['desktop.sessions']?.all.groups[0].name).toBe('Local server');
  await tab('a').press('F2');
  await input.fill('Discard');
  await input.press('Escape');
  await expect(tab('a')).toBeFocused();
  await page.getByRole('button', { name: 'Tab layout' }).click();
  await page.getByRole('menuitem', { name: 'Rename this terminal' }).click();
  await page.getByLabel('Terminal name').fill('Web');
  await page.getByLabel('Terminal name').press('Enter');
  await expect(page.locator('.pane-grip')).toContainText('Shell · Web');
  expect(writes).toEqual([{ id: 'a', name: 'Web' }]);
  await page.getByRole('button', { name: 'Close tab · Tests' }).click();
  await expect(tab('c')).toHaveCount(0);
  await expect(tab('a')).toHaveAttribute('aria-pressed', 'true');
  const end = page.getByRole('button', { name: 'Close tab · Review' });
  await end.click();
  const prompt = page.getByRole('alertdialog');
  await expect(prompt.getByRole('button', { name: 'Keep running' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(prompt).toHaveCount(0);
  expect(writes.at(-1)).toEqual({ id: 'c', close: true });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ colorScheme: 'light' });
  await end.click();
  await page.screenshot({ path: test.info().outputPath('tab-end.png') });
  await prompt.getByRole('button', { name: 'End session' }).click();
  await expect(tab('b')).toHaveCount(0);
  await expect(tab('a')).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toEqual([{ id: 'a', name: 'Web' }, { id: 'c', close: true }, { id: 'b', close: true }]);
});

test('CLI ignores active work and old conversation tabs, and legacy links reopen Chat directly', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), writes = [], streams = [];
  const run = { id: 'aaa', title: 'Check retries', input: 'Check retries', project: { name: 'Checkout' }, createdAt: new Date().toISOString(),
    mode: 'live', status: 'implementing', kind: 'answer', events: [], interactions: [], checks: [], artifacts: [] };
  state.runs = [run];
  state.preferences.values['desktop.sessions'] = { all: { tabs: ['aaa'], panes: ['aaa'], focus: 0, vertical: false } };
  await page.route('/api/runs/aaa/events', route => {
    streams.push('aaa');
    return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' });
  });
  await page.route('/api/runs/aaa/history', route => route.fulfill({ json: [] }));
  await page.route(/\/sessions\?/, async route => route.fulfill({ response: await request.get('/') }));
  page.on('request', req => { if (req.method() === 'POST' && /\/api\/(runs|terminals)/.test(req.url())) writes.push(req.url()); });
  await page.goto('/');
  const cli = page.getByRole('link', { name: 'CLI', exact: true });
  await cli.click();
  await expect(cli.locator('small')).toHaveCount(0);
  await expect(page.getByText('Open a terminal')).toBeVisible();
  await expect(page.locator('.session-tab')).toHaveCount(0);
  await page.getByRole('button', { name: 'All sessions' }).click();
  await expect(page.getByText('No matching sessions.')).toBeVisible();
  expect(streams).toEqual([]);
  await page.goto('/sessions?open=aaa');
  await expect(page).toHaveURL(/\/chat\/aaa$/);
  await expect(page.locator('.chat-row [aria-current=page]')).toHaveCount(1);
  await expect(page.getByLabel('Task conversation')).toBeVisible();
  await page.goto('/sessions?id=aaa&panel=chat');
  await expect(page).toHaveURL(/\/chat\/aaa\?panel=chat$/);
  await expect(page.getByLabel('Task conversation')).toBeVisible();
  await expect(page.locator('.session-tab, .new-session')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('CLI restores split order, keeps terminal shortcuts out of the PTY and searches providers', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.sessions = ['claude', 'codex', 'grok'].map((profile, i) => ({
    id: String(i), name: 'Example', profile, access: 'standard', status: 'running', activity: 'Quiet',
  }));
  const inputs = [];
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    state.preferences.values[key] = value;
    return route.fulfill({ json: {} });
  });
  await page.route(/\/api\/terminals\/\d+$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' });
    const data = route.request().postDataJSON();
    if (data.input) inputs.push(data.input);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  const sessions = page.getByRole('link', { name: 'CLI', exact: true });
  await sessions.click();
  await expect(page.getByRole('application', { name: 'grok terminal' })).toBeVisible();
  const panes = page.getByRole('application');
  const tab = profile => page.getByRole('button', { name: new RegExp('^Example.*' + ({ claude: 'Claude Code', codex: 'Codex', grok: 'Grok Build' })[profile] + '$') });
  const area = page.locator('.session-panes');
  const box = await area.boundingBox();
  const drag = async (source, x, y, hint) => {
    await source.hover();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 12 });
    await expect(page.locator('.session-drops')).toHaveText(hint);
    await expect(page.locator('.drag-held, .tile[data-lifted]')).toHaveCount(1);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    if (hint === 'Split right') await page.screenshot({ path: test.info().outputPath('drop.png') });
    await page.mouse.up();
  };
  await drag(tab('claude'), .94, .5, 'Split right');
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAccessibleName('grok terminal');
  await drag(page.locator('.pane-grip').first(), .75, .5, 'Swap panes');
  const divider = page.getByRole('separator', { name: 'Pane size' });
  await divider.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5, { steps: 8 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', '60');
  await page.screenshot({ path: test.info().outputPath('split.png') });
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await page.getByRole('link', { name: 'New chat', exact: true }).click();
  await sessions.click();
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await expect(divider).toHaveAttribute('aria-valuenow', '60');
  await divider.dblclick();
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  const grouped = page.locator('.session-tab').filter({ hasText: /, / });
  await expect(page.locator('.session-tab')).toHaveCount(2);
  const bounds = await panes.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()));
  expect(bounds[1].left - bounds[0].right).toBeCloseTo(1, 0);
  await grouped.locator('button[aria-pressed]').dblclick();
  await page.getByLabel('Tab name').fill('Pair');
  await page.getByLabel('Tab name').press('Enter');
  await expect(grouped).toContainText('Pair');
  await panes.first().press('Control+]');
  await expect(panes).toHaveCount(1);
  await expect(panes.first()).toHaveAccessibleName('codex terminal');
  await panes.first().press('Control+[');
  await expect(panes).toHaveCount(2);
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await panes.last().hover();
  await expect(panes.last()).toBeFocused();
  await panes.first().hover();
  await expect(panes.first()).toBeFocused();
  await page.keyboard.press('Alt+2');
  await expect(panes.last()).toBeFocused();
  await page.keyboard.press('Alt+f');
  await expect(panes).toHaveCount(1);
  await page.keyboard.press('Alt+f');
  await expect(panes).toHaveCount(2);
  await page.locator('.pane-grip').first().dblclick();
  await expect(panes).toHaveCount(1);
  await page.locator('.pane-grip').first().dblclick();
  await expect(panes).toHaveCount(2);
  await tab('codex').hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .25, box.y + box.height * .5, { steps: 6 });
  await expect(page.locator('.session-drops')).toHaveText('Open here');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(panes.first()).toHaveAccessibleName('claude terminal');
  await drag(tab('codex'), .25, .95, 'Split bottom');
  await expect(panes).toHaveCount(3);
  await expect(page.locator('.session-tab')).toHaveCount(1);
  await expect(page.locator('.session-tab')).toContainText('Pair');
  const stacked = page.locator('.stacked>.gutter-slot>.session-divider');
  await stacked.press('ArrowDown');
  await expect(stacked).toHaveAttribute('aria-valuenow', '55');
  await page.screenshot({ path: test.info().outputPath('nested-split.png') });
  await page.locator('[data-pane-id="1"] .pane-grip').dragTo(page.locator('.desk-tabs'));
  await expect(panes).toHaveCount(2);
  await expect(tab('codex')).toBeVisible();
  await tab('codex').dragTo(grouped);
  await expect(page.locator('.desk-tabs button').first()).toContainText('Codex');
  await page.getByRole('button', { name: 'Tab layout' }).click();
  await page.getByRole('menuitem', { name: 'Move focused panel to new tab' }).click();
  await expect(panes).toHaveCount(1);
  await page.keyboard.press('Meta+f');
  await page.getByLabel('Search sessions').fill('codex');
  const result = page.getByRole('button', { name: 'codex · Example' });
  await expect(result).toBeVisible();
  const target = await area.boundingBox();
  await result.dragTo(area, { targetPosition: { x: target.width - 20, y: target.height / 2 } });
  await expect(page.getByLabel('Search sessions')).toHaveCount(0);
  await expect(panes).toHaveCount(2);
  await expect(panes.last()).toHaveAccessibleName('codex terminal');
  await page.locator('.pane-grip').last().dragTo(page.locator('.desk-tabs'));
  await expect(panes).toHaveCount(1);
  await expect(tab('codex')).toBeVisible();
  expect(inputs).toEqual([]);
});

test('A named workspace can observe review notifications without choosing a repository or activating work', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), writes = [];
  state.projects = [{ id: 'aa', name: 'Dashboard' }, { id: 'bb', name: 'Service' }];
  state.webhooks = { reviews: true, tickets: false };
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    if (key === 'desktop.workspaces') state.preferences.values[key] = value;
    if (key === 'director.workflows') {
      state.workflows = value;
      writes.push(value);
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('button', { name: 'New project' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Request options').getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill('Product');
  await page.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByRole('button', { name: 'Edit project' })).toBeVisible();
  await page.getByRole('link', { name: 'Workflows' }).click();
  const picker = name => page.getByRole('combobox', { name, exact: true });
  const option = name => page.getByRole('option', { name, exact: true });
  await expect(picker('Project')).toContainText('Product');
  await setUp(page, 'Pull request reviews');
  await picker('Trigger').click();
  await option('Webhook + schedule').click();
  await picker('Permission').click();
  await option('Active').click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toEqual([]);
  await setUp(page, 'Pull request reviews');
  await picker('Trigger').click();
  await option('Webhook + schedule').click();
  await page.getByRole('button', { name: 'Save paused' }).click();
  await expect.poll(() => writes.length).toBe(1);
  const [workspace] = state.preferences.values['desktop.workspaces'];
  expect(workspace.projectIds).toEqual(['aa', 'bb']);
  expect(writes[0]).toEqual([{ source: 'reviews', workspaceId: workspace.id, mode: 'observe', trigger: 'hybrid', notify: 'attention', paused: true }]);
  await expect(page.getByText(/Every 30 minutes/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check Pull request reviews now' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Resume Pull request reviews' }).click();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1][0]).toEqual({ ...writes[0][0], paused: false });
  const scans = [];
  await page.route('/api/director/scan', route => {
    scans.push(route.request().postDataJSON());
    return route.fulfill({ json: [] });
  });
  await expect(page.getByRole('button', { name: 'Check all now' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check Pull request reviews now' }).click();
  await expect.poll(() => scans).toEqual(writes[1]);
});

test('Home adapts to current evidence and search exposes quiet work', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1200, height: 800 });
  state.projects = [{ id: 'a', name: 'Checkout' }];
  state.runs = Array.from({ length: 11 }, (_, i) => ({
    id: String(i), kind: 'answer', status: 'ready', project: { name: i ? 'Accounts' : 'Checkout' },
    title: 'Review PR ' + (i + 1), reviewOutcome: 'clear', excerpt: 'No actionable findings.',
  }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'What’s next?' })).toBeVisible();
  const draft = page.getByLabel('Request', { exact: true });
  await page.screenshot({ path: test.info().outputPath('quiet.png') });
  await draft.fill('Check what needs my attention');
  Object.assign(state.runs[0], { reviewOutcome: 'findings', excerpt: 'A retry can charge twice.' });
  state.runs[1].reviewOutcome = 'incomplete';
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByText('Two items need you.')).toBeVisible();
  await expect(page.getByText(/1 incomplete · 9 reported no findings/)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Work', exact: true }).getByRole('link', { name: '2 Needs you' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Review PR 11')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('home.png') });
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.keyboard.press('Meta+k');
  await page.getByLabel('Find work or commands').fill('Review PR 11');
  await expect(page.getByRole('link', { name: /Review PR 11/ })).toHaveAttribute('href', '/chat/10');
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Work', exact: true }).getByRole('link', { name: /Done/ }).click();
  await page.goBack();
  await expect(draft).toHaveValue('Check what needs my attention');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: test.info().outputPath('mobile.png') });
  expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  state.board = { items: { 0: { done: { runId: '0' } }, 1: { done: { runId: '1' } } } };
  await page.evaluate(() => window.dispatchEvent(new Event('dispatch-refresh')));
  await expect(page.getByText('What’s next?')).toBeVisible();
});

test('A review opens verdict first with a local handoff and keeps the transcript on demand', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  const run = { id: 'aaa', projectId: 'aa', project: { name: 'Checkout' }, title: 'Review payment retries',
    mode: 'live', status: 'ready', kind: 'answer', reviewOutcome: 'findings', excerpt: 'A retry can charge twice.',
    input: 'Review payment retries', summary: 'A retry can charge twice.\n\nThe key changes on retry in `payments.ts:48`. Reuse the same order key and add a regression test.',
    events: [], interactions: [], checks: [], artifacts: [], createdAt: new Date().toISOString() };
  run.sessionId = 'resumable';
  state.runs = [{ ...run, summary: null, resumable: true }];
  await page.route('/api/runs/aaa/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/aaa/history', route => route.fulfill({ json: [] }));
  const saved = [];
  await page.route('/api/tasks', route => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 'bb' } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('link', { name: '1 Needs you' }).click();
  await page.getByRole('list', { name: 'Work', exact: true }).getByText('A retry can charge twice.').click();
  await expect(page.getByText('A retry can charge twice.')).toBeVisible();
  await expect(page.getByLabel('Conversation history')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Result' })).toHaveCount(0);
  await expect(page.getByLabel('Continue this ticket')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('decision.png') });
  await page.getByText('Conversation and activity').click();
  await expect(page.getByLabel('Conversation history')).toBeVisible();
  await page.getByRole('button', { name: 'Save fix as task' }).click();
  await expect(page).toHaveURL(/task=bb#tasks/);
  expect(saved).toMatchObject([{ kind: 'change', sourceRunId: 'aaa', projectId: 'aa' }]);
});

test('A worktree terminal opens recorded files and checks without fetching hidden chat history', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.sessions = [{ id: 'bbb', name: 'Checkout', runId: 'aaa', profile: 'codex', activity: 'Running', status: 'running' }];
  const run = { id: 'aaa', title: 'Fix retries', project: { name: 'Checkout' }, status: 'ready', kind: 'change',
    worktree: true, hasChecks: true, events: [], artifacts: [], checks: [{ name: 'Retry test', status: 'passed' }] };
  state.runs = [run];
  const loads = [];
  await page.route('/api/runs/aaa/history', route => { loads.push('history'); return route.fulfill({ json: [] }); });
  await page.route('/api/terminals/bbb', route => route.fulfill(route.request().method() === 'GET' ?
    { contentType: 'text/event-stream', body: 'data: {"spans":[[0,0,"✓ Retry test passed"]],"hidden":true}\n\n' } : { json: {} }));
  await page.route('/api/runs/aaa/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/aaa/diff', route => {
    loads.push('diff');
    return route.fulfill({ json: { diff: 'diff --git a/pay.ts b/pay.ts\n--- a/pay.ts\n+++ b/pay.ts\n@@ -1 +1 @@\n-key()\n+order.key' } });
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await expect(page.getByText('✓ Retry test passed')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', '/chat/aaa');
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('sessions.png') });
  expect(loads).toEqual([]);
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: /pay.ts/ }).click();
  await expect(page.getByText('Changed files', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Checks', exact: true }).click();
  await expect(page.getByText('Retry test')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pop out', exact: true })).toHaveAttribute('href', '/chat/aaa?panel=checks');
  expect(loads).toEqual(['diff']);
});

test('a shared ticket queue needs no repository and never activates on selection', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await desktop(page, request), writes = [];
  state.projects = [];
  state.ticketSources = [{ id: 'tracker', connections: [
    { key: 'queue-shared', label: 'Board · Product', projects: [], shared: true, read: true },
  ] }];
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    if (key === 'director.workflows') {
      state.workflows = value;
      writes.push(value);
    }
    return route.fulfill({ json: {} });
  });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByLabel('Request', { exact: true })).toBeVisible();
  await expect(page.getByText('All workspaces')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('empty-home.png') });
  await page.getByRole('link', { name: 'Workflows' }).click();
  await setUp(page, 'Ticket queue');
  await expect(page.getByLabel('Read connection')).toContainText('Board · Product');
  await page.screenshot({ path: testInfo.outputPath('ticket-queue.png') });
  await page.getByLabel('Permission', { exact: true }).click();
  await page.getByRole('option', { name: 'Active' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toEqual([]);
  await setUp(page, 'Ticket queue');
  await page.getByRole('combobox', { name: 'Trigger' }).click();
  await page.getByRole('option', { name: 'Schedule', exact: true }).click();
  await page.getByRole('button', { name: 'Save paused' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual([{ workspaceId: 'all', source: 'tickets', mode: 'observe', trigger: 'schedule',
    connector: 'tracker', connectionId: 'queue-shared', paused: true, notify: 'attention', times: ['09:00','12:30','16:00'] }]);
});

test('CLI keeps completed work out of the switcher and restores a split of its conversations without browser storage', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.runs = [{ id: 'c', title: 'Completed review', status: 'ready', kind: 'answer' }];
  state.sessions = ['a', 'b'].map(id => ({ id, profile: 'claude', sessionId: `00000000-0000-4000-8000-00000000000${id}`, name: 'Shell ' + id, status: 'running', activity: 'Quiet' }));
  const kept = state.sessions.map(({ sessionId }) => ({ id: sessionId, cli: 'claude', name: 'Work', where: 'x', path: '~', at: new Date().toISOString(), gone: false }));
  await page.route('/api/cli-sessions', route => route.fulfill({ json: kept }));
  await page.route(/\/api\/cli-sessions\/.+$/, route => route.fulfill({ status: 409, json: { error: 'Not signed in' } }));
  const launches = [];
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    state.preferences.values[key] = value;
    return route.fulfill({ json: {} });
  });
  await page.route('/api/terminals', route => { launches.push(route.request().postDataJSON()); return route.abort(); });
  await page.route(/\/api\/terminals\/[ab]$/, route => route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' }));
  // The test server serves the browser shell. Desktop routes come from the mocked workspace.
  await page.route('/sessions', async route => route.fulfill({ response: await request.get('/') }));
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'All sessions' }).click();
  await expect(page.getByRole('main').getByText(/Completed review/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Open beside · Shell a' }).click();
  await expect(page.locator('.session-pane[data-focused=true] .desk-screen')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Open beside · Shell a' })).toHaveCount(0);
  await page.getByRole('separator', { name: 'Pane size' }).press('ArrowRight');
  await expect.poll(() => state.preferences.values['desktop.sessions']?.all?.groups[0]?.tree.ratio).toBe(55);
  state.sessions = [];
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText('Not signed in')).toHaveCount(2);
  await expect(page.getByRole('separator', { name: 'Pane size' })).toHaveAttribute('aria-valuenow', '55');
  await expect(page.getByRole('application')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close tab · Shell b (claude)' }).click();
  await expect(page.getByText('Not signed in')).toHaveCount(1);
  await expect(page.getByRole('separator', { name: 'Pane size' })).toHaveCount(0);
  expect(launches).toEqual([]);
});

test('Home and New workflow share a paused editor, preview, history and explicit lifecycle actions', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), calls = [];
  state.projects = [];
  state.workflowChecks = {};
  await page.route('/api/settings', route => {
    const { key, value } = route.request().postDataJSON();
    if (key === 'director.workflows') {
      state.workflows = value;
      calls.push(value);
    }
    return route.fulfill({ json: {} });
  });
  await page.route('/api/director/messages', route => { calls.push('provider'); return route.abort(); });
  await page.route('/api/director/scan', route => { calls.push('scan'); return route.abort(); });
  await page.route(/\/api\/director\/history\?/, route => route.fulfill({ json: [{ id: 1, at: Date.now(), message: 'Earlier check' }] }));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1120, height: 780 });
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Request', { exact: true });
  const text = 'Create a workflow to prepare a morning briefing at 08:15';
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByLabel('Local times')).toHaveValue('08:15');
  await button('Preview').click();
  await expect(page.getByLabel('Workflow preview')).toContainText('08:15');
  await page.screenshot({ path: test.info().outputPath('workflow-preview.png') });
  await button('Cancel').click();
  await expect(input).toHaveValue(text);
  expect(calls).toEqual([]);
  await input.press('Enter');
  await button('Save paused').click();
  await page.getByRole('link', { name: 'View workflows' }).click();
  await expect(button('Resume Engineering briefing')).toBeVisible();
  expect(calls).toEqual([[{ source: 'briefing', mode: 'observe', trigger: 'schedule', workspaceId: 'all',
    notify: 'attention', times: ['08:15'], paused: true }]]);
  await button('New workflow').click();
  await page.getByLabel('What should happen').fill('Investigate failed builds');
  await page.getByRole('combobox', { name: 'Permission' }).click();
  await page.getByRole('option', { name: 'Runs commands and changes things' }).click();
  await page.setViewportSize({ width: 390, height: 750 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.getByRole('option', { name: 'Runs commands and changes things' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('workflow-mobile.png') });
  await button('Save paused').click();
  const resume = button('Resume Investigate failed builds');
  await expect(resume).toBeVisible();
  expect(calls[1][1]).toMatchObject({ source: 'check', trigger: 'manual', mode: 'active', paused: true });
  await resume.click();
  await button('Cancel').click();
  expect(calls.length).toBe(2);
  await resume.click();
  await button('Resume').click();
  await button('Pause Investigate failed builds').click();
  await expect(resume).toBeVisible();
  await button('Options for Investigate failed builds').click();
  await page.getByRole('menuitem', { name: 'Edit workflow' }).click();
  await page.getByLabel('What should happen').fill('Check build failures');
  await button('Save paused').click();
  await expect(button('Resume Check build failures')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('workflow-list-mobile.png') });
  await page.setViewportSize({ width: 1160, height: 780 });
  await button('Options for Check build failures').click();
  await page.getByRole('menuitem', { name: 'Execution history' }).click();
  await expect(page.getByText('Earlier check')).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('workflow-list.png') });
  await button('Options for Check build failures').click();
  await page.getByRole('menuitem', { name: 'Delete workflow' }).click();
  await button('Delete').click();
  await expect(button('Resume Check build failures')).toHaveCount(0);
  expect(calls.at(-1)).toEqual(calls[0]);
  expect(calls.flat().every(w => typeof w === 'object')).toBe(true);
});

test('the workflow editor holds every kind of schedule', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  const state = await desktop(page, request), saved = [];
  Object.assign(state, { workflows: [], workflowChecks: {} });
  await page.route('/api/settings', route => { saved.push(route.request().postDataJSON().value); state.workflows = saved.at(-1); return route.fulfill({ json: {} }); });
  await page.goto('/'); await page.getByRole('link', { name: 'Workflows', exact: true }).first().click();
  const pick = async (label, option) => { await page.getByRole('combobox', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); };
  await page.getByRole('button', { name: 'Set it up yourself' }).click();
  await page.getByLabel('What should happen').fill('Check the backup folder');
  await pick('Trigger', 'Schedule'); await pick('Repeat', 'Every month');
  await page.getByLabel('Days of the month').fill('1, last');
  await pick('Repeat', 'Every few minutes or hours'); await pick('Every', '2 hours');
  await page.getByLabel('Not before').fill('09:00'); await page.getByLabel('Not after').fill('17:00');
  await pick('Permission', 'Runs commands and changes things');
  await page.getByText('Command that decides first').click();
  await page.getByRole('textbox', { name: 'Command that decides first' }).fill('test -d /backup');
  await page.screenshot({ path: testInfo.outputPath('workflow-schedule.png') });
  await page.getByRole('button', { name: 'Save paused' }).click();
  await expect(page.getByText('Every 2 hours, 09:00–17:00')).toBeVisible();
  expect(saved[0][0]).toMatchObject({ every: 120, between: ['09:00', '17:00'], acts: true, command: 'test -d /backup', paused: true });
  for (const left of ['times', 'monthDays', 'daily']) expect(saved[0][0]).not.toHaveProperty(left);
});

test('Composer discloses choices on demand and keeps elevated access visible', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request);
  state.projects = [{ id: 'a', name: 'Example' }];
  await page.setViewportSize({ width: 390, height: 750 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Options' }).click();
  await page.screenshot({ path: test.info().outputPath('options-mobile.png') });
  await expect(page.getByLabel('Request options').getByLabel('Repository', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const access = page.getByRole('button', { name: /^Worker access/ });
  await access.click();
  await page.getByRole('menuitem', { name: /^Full access/ }).click();
  await expect(access).toHaveAccessibleName('Worker access · Full access'); await expect(access).toHaveAttribute('data-risk', 'true');
});

test('The access you pick can become the one for new chats, from the same menu', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), sent = [];
  state.accessMode = 'full'; state.projects = [{ id: 'a', name: 'Example', access: 'full' }];
  await page.route('/api/access', route => { const change = route.request().postDataJSON(); sent.push(change); state.accessMode = change.mode; return route.fulfill({ json: { accessMode: change.mode } }); });
  await page.goto('/');
  const access = page.getByRole('button', { name: /^Worker access/ }), use = page.getByRole('menuitem', { name: /for new chats$/ });
  await expect(access).toHaveAccessibleName('Worker access · Full access');
  await access.click(); await expect(use).toHaveCount(0); await page.getByRole('menuitem', { name: /^Auto/ }).click();
  await expect(access).toHaveAccessibleName('Worker access · Auto'); await access.click();
  await page.screenshot({ path: test.info().outputPath('access-menu.png'), animations: 'disabled' });
  await page.getByRole('menuitem', { name: 'Use Auto for new chats' }).click();
  await expect.poll(() => sent.length).toBe(1); expect(sent[0].mode).toBe('auto');
  await access.click(); await expect(use).toHaveCount(0); await expect(page.getByRole('menuitem', { name: /^Auto/ })).toContainText('Default');
});

async function poppable(page, context, request) {
  const state = await desktop(page, request);
  state.sessions = [['a', 'claude', 'Store'], ['b', 'shell', 'Store'], ['c', 'codex', 'Notes']].map(([id, profile, name]) => ({ id, profile, name, project: name, status: 'running', activity: 'Quiet' }));
  state.preferences.values['desktop.sessions'] = { all: { groups: [{ tree: { a: 'a', b: 'b', ratio: 50, vertical: false }, focus: 'a', name: 'Checkout' }, { tree: 'c', focus: 'c', name: 'Notes' }], current: 'a' } };
  await page.unroute('/api/workspace').catch(() => {});
  await context.route('/api/workspace', route => route.fulfill({ json: state }));
  await context.route(/\/sessions\?/, async route => route.fulfill({ response: await request.get('/') }));
  await context.route('/api/settings', route => { const { key, value } = route.request().postDataJSON(); state.preferences.values[key] = value; return route.fulfill({ json: {} }); });
  await context.route(/\/api\/terminals\/[abc]$/, route => {
    const id = route.request().url().at(-1);
    if (route.request().method() === 'GET') return route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' });
    if (route.request().postDataJSON().close) state.sessions = state.sessions.filter(session => session.id !== id);
    return route.fulfill({ json: {} });
  });
  await page.goto('/'); await page.getByRole('link', { name: 'CLI', exact: true }).click();
  return { state, saved: () => state.preferences.values['desktop.sessions'].all, tab: name => page.locator('.session-tab').filter({ hasText: name }) };
}

const dragOut = async (page, source, label = 'Open in its own window') => {
  const { height } = page.viewportSize();
  await source.hover(); await page.mouse.down(); await page.mouse.move(600, 400, { steps: 5 }); await page.mouse.move(600, height + 60, { steps: 5 });
  await expect(page.locator('.session-drops')).toHaveText(label);
};

test('A tab pops out with its split, is changed there and comes back the same', { tag: '@ui' }, async ({ page, context, request }) => {
  const { saved, tab } = await poppable(page, context, request), screens = page.getByRole('application');
  await expect(tab('Checkout').locator('.tab-marks svg')).toHaveCount(2); await expect(screens).toHaveCount(2);
  const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Pop out this tab' }).click()]);
  await expect(popup.getByRole('application')).toHaveCount(2); await expect(popup.locator('.rail')).toHaveCount(0); await expect(popup.locator('.session-tab')).toHaveCount(1);
  await expect(tab('Checkout')).toHaveCount(0); await expect(tab('Notes')).toHaveAttribute('data-active', 'true'); await expect(screens).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('main.png') });
  await popup.locator('[data-pane-id="b"] .pane-grip').dragTo(popup.locator('[data-pane-id="a"]'), { targetPosition: { x: 8, y: 200 } });
  await expect.poll(() => saved().groups[0].tree).toMatchObject({ a: 'b', b: 'a' });
  // A dropped pane takes the focus one frame later, which would swallow the key.
  await popup.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await popup.getByRole('separator', { name: 'Pane size' }).press('ArrowRight');
  await expect.poll(() => saved().groups[0].tree.ratio).toBe(55);
  await popup.getByRole('button', { name: 'New tab' }).click();
  await popup.screenshot({ path: test.info().outputPath('popped-out.png') });
  await popup.keyboard.press('Escape');
  // The click closes its own window, so the click itself can be reported as interrupted.
  await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', { name: 'Put back in the main window' }).click().catch(error => { if (!popup.isClosed()) throw error; })]);
  await expect(tab('Checkout')).toHaveAttribute('data-active', 'true');
  await expect(screens).toHaveCount(2); await expect(screens.first()).toHaveAccessibleName('shell terminal');
  await expect(page.getByRole('separator', { name: 'Pane size' })).toHaveAttribute('aria-valuenow', '55');
});

test('A tab dragged out of the window opens in its own, and closes with its last terminal', { tag: '@ui' }, async ({ page, context, request }) => {
  const { saved, tab } = await poppable(page, context, request);
  await dragOut(page, tab('Notes').locator('button').first());
  const [notes] = await Promise.all([context.waitForEvent('page'), page.mouse.up()]);
  await expect(notes.getByRole('application')).toHaveAccessibleName('codex terminal');
  await expect(page.getByRole('application')).toHaveCount(2); await expect(tab('Notes')).toHaveCount(0);
  await notes.getByRole('button', { name: 'End session · Notes (codex)' }).click();
  await Promise.all([notes.waitForEvent('close'), notes.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click()]);
  await expect(page.locator('.session-tab')).toHaveCount(1);
  await dragOut(page, page.locator('[data-pane-id="b"] .pane-grip'));
  const [shell] = await Promise.all([context.waitForEvent('page'), page.mouse.up()]);
  await expect(shell.getByRole('application')).toHaveAccessibleName('shell terminal');
  await expect(page.getByRole('application')).toHaveCount(1); expect(saved().groups.map(group => group.tree)).toEqual(['a', 'b']);
  await Promise.all([shell.waitForEvent('close'), page.getByRole('button', { name: 'Bring back 1 tab' }).click()]);
  await expect(page.locator('.session-tab')).toHaveCount(2);
});

test('Tabs move between windows, and every tab is in one of them', { tag: '@ui' }, async ({ page, context, request }) => {
  const { state, saved, tab } = await poppable(page, context, request);
  const [side] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Pop out this tab' }).click()]);
  await expect(side.getByRole('application')).toHaveCount(2);
  const sideTabs = side.locator('.session-tab'), other = 'Move to another window';
  await dragOut(page, tab('Notes').locator('button').first(), other);
  await Promise.all([page.mouse.up(), side.mouse.move(20, 20)]);
  await expect(sideTabs).toHaveCount(2); await expect(sideTabs.first()).toContainText('Notes'); await expect(sideTabs.first()).toHaveAttribute('data-active', 'true');
  await expect(side.getByRole('application')).toHaveAccessibleName('codex terminal');
  await expect(page.locator('.session-tab')).toHaveCount(0); await expect(page.getByText('Open a terminal', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('all-away.png') }); await side.screenshot({ path: test.info().outputPath('two-tabs.png') });
  expect(context.pages()).toHaveLength(2);
  await side.reload(); await expect(sideTabs).toHaveCount(2); await expect(sideTabs.first()).toHaveAttribute('data-active', 'true');
  await sideTabs.last().locator('button').first().click(); await expect(side.getByRole('application')).toHaveCount(2);
  await dragOut(side, sideTabs.last().locator('button').first(), other);
  await Promise.all([side.mouse.up(), page.mouse.move(700, 300)]);
  await expect(tab('Checkout')).toHaveAttribute('data-active', 'true'); await expect(page.getByRole('application')).toHaveCount(2); await expect(sideTabs).toHaveCount(1);
  await dragOut(side, sideTabs.first().locator('button').first(), other); await side.mouse.up();
  await side.waitForTimeout(500); expect(context.pages()).toHaveLength(2);
  expect(saved().groups.map(group => group.name).sort()).toEqual(['Checkout', 'Notes']); expect(saved().current).not.toBeNull();
  state.sessions.push({ id: 'd', profile: 'shell', name: 'Extra', project: 'Extra', status: 'running', activity: 'Quiet' });
  await expect(tab('Extra')).toHaveCount(1); await expect(sideTabs).toHaveCount(1);
  await side.close(); await expect(tab('Notes')).toHaveCount(1);
});

test('A new tab opened in a popped out window stays in it', { tag: '@ui' }, async ({ page, context, request }) => {
  const { state, tab } = await poppable(page, context, request), made = { id: 'd', profile: 'shell', name: 'Fresh', project: 'Fresh', status: 'running', activity: 'Quiet' };
  await context.route('/api/terminals/profiles', route => route.fulfill({ json: { shell: { state: 'ready' } } }));
  await context.route('/api/terminals/d', route => route.fulfill({ contentType: 'text/event-stream', body: ': attached\n\n' }));
  await context.route('/api/terminals', route => { state.sessions.push(made); return route.fulfill({ json: made }); });
  await tab('Notes').locator('button').first().click();
  const [side] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Pop out this tab' }).click()]);
  await side.getByRole('button', { name: 'New tab' }).click();
  await side.getByRole('button', { name: 'Shell', exact: true }).click();
  await expect(side.locator('.session-tab')).toHaveCount(2); await expect(side.getByRole('application')).toHaveAccessibleName('shell terminal');
  await page.waitForResponse('/api/workspace'); await page.waitForResponse('/api/workspace');
  await expect(tab('Fresh')).toHaveCount(0); await expect(page.locator('.session-tab')).toHaveCount(1);
});

test('A popped out tab stays open while the main window is still saving it', { tag: '@ui' }, async ({ page, context, request }) => {
  const { state, tab } = await poppable(page, context, request), groups = state.preferences.values['desktop.sessions'].all.groups;
  state.preferences.values['desktop.sessions'].all.groups = groups.slice(0, 1);
  let arrive; const slow = new Promise(resolve => { arrive = resolve; });
  await context.route('/api/settings', async route => { await slow; await route.fallback(); });
  await page.goto('/'); await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await tab('Notes').locator('button').first().click();
  const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Pop out this tab' }).click()]);
  await expect(popup.getByRole('application')).toHaveAccessibleName('codex terminal');
  for (let polls = 0; polls < 2; polls++) await popup.waitForResponse('/api/workspace');
  await expect(popup.getByRole('application')).toHaveAccessibleName('codex terminal');
  arrive();
  await expect.poll(() => state.preferences.values['desktop.sessions'].all.groups.length).toBe(2);
  await expect(popup.getByRole('application')).toHaveAccessibleName('codex terminal');
});

test('AFK and effort are chosen in the message box and sent with the message', { tag: '@ui' }, async ({ page, request }) => {
  const state = await desktop(page, request), sent = [], levels = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'].map(reasoningEffort => ({ reasoningEffort }));
  state.modelCatalog = { models: [{ provider: 'claude', model: 'opus', displayName: 'Opus', supportedReasoningEfforts: levels }] };
  state.modelDefault = { provider: 'claude', model: null, effort: null, source: 'provider' };
  await page.route('/api/director/messages', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { message: 'Done' } }); });
  await page.goto('/');
  const draft = page.getByRole('textbox', { name: 'Request' }), afk = page.getByRole('button', { name: /^AFK/ }), model = page.getByLabel('Model', { exact: true });
  await expect(afk).toHaveAttribute('aria-pressed', 'false'); await afk.click(); await expect(afk).toHaveAttribute('aria-pressed', 'true');
  await model.click(); const slider = page.getByRole('slider', { name: 'Model reasoning' });
  await slider.press('End'); await expect(slider).toHaveAttribute('aria-valuetext', 'Max');
  await page.screenshot({ path: test.info().outputPath('effort.png') });
  await page.getByRole('button', { name: 'Ultracode' }).click(); await expect(model).toContainText('Ultracode');
  await page.keyboard.press('Escape'); await draft.fill('Build it'); await draft.press('Enter');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ afk: true, execution: { provider: 'claude', model: null, effort: 'ultracode' } });
});
