import { test, expect } from './fixtures.mjs';

const surfaces = [
  { name: 'Home', path: '/', field: 'Request', submit: 'Send' },
  { name: 'Chat', path: '/chat/d1', field: 'Continue this ticket', submit: 'Continue' },
];

async function workspace(page, request) {
  const original = await (await request.get('/api/workspace')).json();
  const run = { id: 'd1', input: 'Review the report', title: 'Review the report', summary: 'Ready.',
    mode: 'live', kind: 'answer', status: 'ready', sessionId: 'conversation', createdAt: new Date().toISOString(),
    project: { name: 'Workspace' }, events: [], interactions: [], checks: [], artifacts: [] };
  const state = { ...original, desktop: true, chatActions: false, runs: [run], tasks: [], messages: [],
    board: {}, sessions: [], activity: [], workflows: [] };
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await page.route('/api/runs/d1/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify(run) + '\n\n' }));
  await page.route('/api/runs/d1/history', route => route.fulfill({ json: [] }));
  const sends = [];
  await page.route(/\/api\/(director\/messages|runs\/d1\/followup)$/, route => {
    sends.push(route.request().url());
    return route.abort();
  });
  return sends;
}

function installBridge() {
  const attempts = new Map();
  window.calls = [];
  window.webkit = { messageHandlers: { dictation: { postMessage: async ({ action, id }) => {
    window.calls.push(action);
    if (action === 'start') {
      if (window.problem) throw new Error(window.problem);
      return new Promise(resolve => attempts.set(id, resolve));
    }
    if (action === 'stop' && window.stopFailure) throw new Error('Stop failed. Try again.');
    attempts.get(id)(action === 'stop' ? 'new words' : 'discarded words');
    attempts.delete(id);
    return true;
  } } } };
}

for (const { name, path, field, submit } of surfaces) {
  test(name + ' explains when dictation has no local bridge', { tag: '@ui' }, async ({ page, request }) => {
    const sends = await workspace(page, request);
    await page.goto(path);
    const draft = page.getByRole('textbox', { name: field, exact: true });
    await draft.fill('Existing draft');
    await page.getByRole('button', { name: 'Dictation unavailable' }).click();
    await expect(page.getByRole('alert')).toContainText('Open a local Dispatch profile');
    await expect(draft).toHaveValue('Existing draft');
    expect(sends).toEqual([]);
  });

  test(name + ' retries dictation, stops into the edited draft and discards cancelled and late replies', { tag: '@ui' }, async ({ page, request }) => {
    const sends = await workspace(page, request);
    await page.addInitScript(installBridge);
    await page.goto(path);
    const draft = page.getByRole('textbox', { name: field, exact: true });
    const send = page.getByRole('button', { name: submit, exact: true });
    const start = page.getByRole('button', { name: 'Dictate on this Mac' });
    const stop = page.getByRole('button', { name: 'Stop dictation' });
    await draft.fill('Existing draft');
    for (const problem of [
      'Allow Dispatch in Microphone.', 'Allow Dispatch in Speech Recognition.', 'Choose an input.',
      'Choose a supported language.', 'Wait for speech files to download.', 'Focus this window.',
    ]) {
      await page.evaluate(message => { window.problem = message; }, problem);
      await start.click();
      await expect(page.getByRole('alert')).toHaveText(problem);
      await expect(draft).toHaveValue('Existing draft');
      await expect(send).toBeEnabled();
    }
    await page.evaluate(() => { window.problem = ''; window.stopFailure = true; });
    await start.click();
    await stop.click();
    await expect(page.getByRole('alert')).toHaveText('Stop failed. Try again.');
    await expect(draft).toHaveValue('Existing draft');
    await page.evaluate(() => { window.calls = []; window.stopFailure = false; });
    await start.click();
    await expect(send).toBeDisabled();
    await draft.fill('Edited draft');
    await draft.press(name === 'Home' ? 'Enter' : 'Control+Enter');
    await stop.click();
    await expect(draft).toHaveValue('Edited draft new words');
    await expect(send).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await start.click();
    await page.getByRole('button', { name: 'Cancel dictation' }).click();
    await start.click();
    await page.keyboard.press('Escape');
    await expect(draft).toHaveValue('Edited draft new words');
    await start.click();
    await page.getByRole('link', { name: 'Workflows', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.calls)).toEqual([
      'start', 'stop', 'start', 'cancel', 'start', 'cancel', 'start', 'cancel',
    ]);
    await page.goBack();
    await expect(draft).toHaveValue('Edited draft new words');
    await expect(start).toBeEnabled();
    expect(sends).toEqual([]);
  });
}
