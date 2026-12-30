// A computer called Work laptop with a server called Shed, for the device screens.
const now = Date.now(), minute = 60_000, ago = minutes => new Date(now - minutes * minute).toISOString();
export const shedOrigin = 'https://shed.example.test', ids = { fresh: '10000000-0000-4000-8000-000000000001', stored: '10000000-0000-4000-8000-000000000002', waiting: '10000000-0000-4000-8000-000000000003', clone: '10000000-0000-4000-8000-000000000004' };
const model = (provider, id, displayName) => ({ provider, model: id, displayName, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' });

export const shed = {
  origin: shedOrigin, name: 'Shed', online: true, seen: now, problem: null, revoked: false, access: ['run', 'manage'], staysOn: true, runs: 'worktrees', asks: [], platform: 'linux', account: 'personal',
  connections: [{ id: 'github', name: 'GitHub', on: false, state: 'off' }],
  providers: [{ id: 'claude', name: 'Claude', ready: true }, { id: 'codex', name: 'Codex', ready: false }], models: [model('claude', 'opus', 'Opus')], repositories: ['example.com/team/billing', 'example.com/team/web'], profiles: [{ id: 'p1', name: 'Work', detail: '42 chats · 3 projects', open: true }],
};
export const offlineShed = { ...shed, online: false, seen: now - 3 * 60 * minute };
export const accessList = [
  { id: 'd1', kind: 'computer', name: 'Work laptop', access: ['run', 'manage'], profiles: ['Work'], seen: now, online: true, expires: null },
  { id: 'd2', kind: 'computer', name: 'Home PC', access: [], profiles: ['Work'], seen: now - 26 * 60 * minute, online: false, expires: null },
  { id: 'd3', kind: 'browser', name: 'My phone', access: 'full', seen: now - 12 * minute, online: false, expires: now + 30 * 1440 * minute },
];
export const agents = [
  { id: 'claude', name: 'Claude', state: 'ready', command: 'curl -fsSL https://claude.ai/install.sh | bash', guide: 'https://code.claude.com/docs/en/setup', folder: '~/.local/bin' },
  { id: 'codex', name: 'Codex', state: 'login', command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', guide: 'https://developers.openai.com/codex/cli', folder: '~/.local/bin' },
  { id: 'opencode', name: 'OpenCode', state: 'missing', command: 'curl -fsSL https://opencode.ai/v2/install | bash', guide: 'https://opencode.ai/docs', folder: '~/.opencode/bin' },
];
export const connection = { id: 'github', name: 'GitHub', icon: null, state: 'missing', command: 'set -eu\ncurl -fL -O "https://github.com/cli/cli/releases/download/v2.0.0/gh.tar.gz"', tool: 'GitHub CLI', guide: 'https://cli.github.com', folder: '~/.local/bin', signInHelp: 'Copy the one-time code shown below, press Enter there, then enter the code on GitHub’s page.' };
export const profiles = [{ id: 'p1', name: 'Work', current: true, keptOn: shedOrigin, remote: 'p1', contents: '42 chats', openOn: [{ name: 'Work laptop', here: true }] }, { id: 'p2', name: 'Personal', current: false, keptOn: null, detail: '6 chats' }];

const turn = (id, fields) => ({ id, chat: id, previous: null, device: 'server', deviceName: 'Shed', status: 'ready', provider: 'claude', model: 'opus', files: [], branch: null, commit: null, pushed: false, pr: null, repositories: [{ name: 'billing', remote: 'example.com/team/billing' }], ...fields });
export const storedTurns = [turn(ids.stored, { title: 'Why invoices round twice', request: 'Why do some invoices round twice?', answer: 'Two places round the total.\n\n1. `lineTotal()` rounds each line to cents.\n2. `invoiceTotal()` rounds the sum **again**, after tax.\n\nKeep the second one and let lines carry four decimals.', createdAt: ago(40), finishedAt: ago(36) })];
const threadOf = ([first], extra) => ({ id: first.id, chat: first.chat, forkOf: null, named: false, filed: false, decided: false, title: first.title, pinned: false, settled: false, project: { name: 'Invoices', ticket: null, title: null }, repositories: ['billing'], turnIds: [first.id], latest: { id: first.id, device: first.device, deviceName: first.deviceName, status: 'ready', finishedAt: first.finishedAt, here: false }, ...extra });
export const tested = [
  { scope: 'change', scenario: 'A refund keeps its reason', input: 'Send a refund with the reason “Damaged”', expected: 'The reason is saved', observed: 'The reason is saved' },
  { scope: 'change', scenario: 'The form asks for a reason before it can be sent', input: 'Open the form and press Send', expected: 'A message asks for a reason', observed: 'Step passed; the capture shows the message under the field' },
  { scope: 'regression', scenario: 'A refund without a reason still loads', input: 'Open a refund from last year', expected: { status: 200 }, observed: { status: 200 } },
  { scope: 'regression', scenario: 'The monthly export has the same columns', input: 'Export June', expected: { columns: 9 }, observed: { columns: 10 } },
];
const answerWithResults = `The refund form now asks for a reason, and the API stores it.\n\n${tested.map(item => `DISPATCH_PROOF: ${JSON.stringify(item)}`).join('\n')}\nDISPATCH_PROOF: {"scope":"change","scenario":"cut o\n\nDISPATCH_REMAINING:\n- Try the form on a phone\n\nDISPATCH_COMMIT: feat(refund): ask for a reason`;
export const changedTurn = turn('10000000-0000-4000-8000-00000000000a', { title: 'Ask for a refund reason', request: 'Ask for a reason when someone sends a refund.', answer: answerWithResults, files: ['web/refund.jsx', 'api/refund.js'], branch: 'refund-reason', commit: 'abc', pushed: true, createdAt: ago(30), finishedAt: ago(12) });
export const refundDiff = `diff --git a/api/refund.js b/api/refund.js
--- a/api/refund.js
+++ b/api/refund.js
@@ -1,5 +1,6 @@
 export async function saveRefund(db, refund) {
-  const { order, amount } = refund;
+  const { order, amount, reason } = refund;
+  if (!reason?.trim()) throw new InputError('Give a reason for this refund.');
   await requireOrder(db, order);
-  return db.refunds.insert({ order, amount });
+  return db.refunds.insert({ order, amount, reason: reason.trim() });
 }
diff --git a/web/refund.jsx b/web/refund.jsx
--- a/web/refund.jsx
+++ b/web/refund.jsx
@@ -8,4 +8,5 @@
   <form onSubmit={send}>
     <Field label="Amount" name="amount"/>
+    <Field label="Reason" name="reason" required/>
     <Button type="submit">Send refund</Button>
   </form>
`;
const laptopTurn = turn('10000000-0000-4000-8000-000000000009', { device: 'd1', deviceName: 'Work laptop', title: 'Add a refund reason field', request: 'Add a refund reason field to the form.', answer: 'Added. The form now asks for a reason and the API stores it.', files: ['web/refund.tsx', 'api/refund.ts'], branch: 'refund-reason', commit: 'abc', pushed: true, createdAt: ago(90), finishedAt: ago(80) });

export const sentChat = (id, fields) => ({ id, origin: shedOrigin, device: 'Shed', online: true, state: 'sent', uncertain: false, chat: id, repository: 'billing', project: { name: 'Invoices', ticket: null, title: null }, mine: true, createdAt: now - 4 * minute, progress: null, ...fields });
export const running = sentChat(ids.fresh, { title: 'Move invoice emails to the queue', input: 'Move invoice emails to the queue, with a retry when the mail service is down.', progress: { id: ids.fresh, phase: 'running', run: { status: 'implementing', label: 'Working', provider: 'claude', model: 'opus', project: 'billing', access: 'worktrees', activity: 'Running the billing tests', writing: 'The sender is called from two places. I am moving both behind `enqueueInvoiceEmail()` so a failed send is tried again after one, five and thirty minutes.', question: null } } });
export const waiting = sentChat(ids.waiting, { title: 'Check the nightly export', input: 'Check why the nightly export was empty yesterday.', state: 'waiting', online: false });
export const needsClone = sentChat(ids.clone, { title: 'Update the pricing page', input: 'Update the pricing page copy.', repository: 'web', progress: { id: ids.clone, phase: 'blocked', blocked: { reason: 'repository', name: 'web', clone: true, options: [], message: null, problem: null } } });

export const workflows = [
  { id: 'w1', key: null, runsOn: 'server', place: 'Shed', here: false, zone: 'Europe/London', scope: 'Global', problem: null, policy: { source: 'check', id: 'c1', workspaceId: 'all', mode: 'active', trigger: 'schedule', notify: 'attention', times: ['07:30'], prompt: 'Look for failed payments since yesterday', success: 'List each one with its cause.' } },
];
export const sharedProfile = { state: 'connected', origin: shedOrigin, name: 'Work laptop', synced: true, waiting: 0, problem: null, stored: 'Work', device: 'd1', workflows, threads: [threadOf(storedTurns), threadOf([changedTurn]), threadOf([laptopTurn], { latest: { id: laptopTurn.id, device: 'd1', deviceName: 'Work laptop', status: 'ready', finishedAt: laptopTurn.finishedAt, here: true } })],
  openOn: [{ id: 'd1', name: 'Work laptop', online: true, seen: now }, { id: 'd2', name: 'Home PC', online: false, seen: now - 26 * 60 * minute }] };
export const clientDevices = extra => ({ self: { name: 'Work laptop', account: 'work', staysOn: false, reach: 'off', runs: 'off', connections: [{ id: 'github', name: 'GitHub', icon: null, on: true }], profiles: [] }, nearby: [], servers: [shed], chats: [running], profiles, joining: null, asks: [], ...extra });

const signInPage = 'https://claude.ai/oauth/authorize?state=' + 'example-'.repeat(9);
const terminalFrame = id => {
  const lines = id === 'login-github' ? ['! First copy your one-time code: 4F2A-91CD', 'Press Enter to open https://github.com/login/device in your browser...'] : id.startsWith('login') ? ['If the browser didn’t open, visit:', signInPage.slice(0, 80), signInPage.slice(80), 'Paste code here if prompted >'] : ['Setting up OpenCode…', 'Downloading version 2.0.4', '########################        62%'];
  return { spans: lines.map((text, row) => [row, 0, text.padEnd(80), null, null, false, false, false, false, false]), cursor: [lines.length - 1, lines.at(-1).length + 1], hidden: false, scroll: 0, rows: 16, cols: 80 };
};
// Serves this state to a page, and records what the page sends.
export async function openDevices(page, request, { devices = clientDevices(), shared = sharedProfile, desktop = {}, added = [], missing = [], turnChange = {} } = {}) {
  const original = await (await request.get('/api/workspace')).json(), calls = [];
  const state = { ...original, desktop: true, tasks: [], projects: [{ id: 'billing', name: 'billing', access: 'worktrees' }], board: { folders: [], items: {} }, runs: [], sessions: [], activity: [], workflowChecks: {}, workflows: [], shared: structuredClone(shared), devices: structuredClone(devices), ...desktop };
  const reply = (path, answer) => page.route(path, async route => {
    const input = route.request().method() === 'POST' ? route.request().postDataJSON() : null, url = new URL(route.request().url()).pathname;
    if (input) calls.push([url, input]);
    return route.fulfill({ json: await answer(input, url) ?? {} });
  });
  await page.route('/api/workspace', route => route.fulfill({ json: state }));
  await reply('/api/devices/manage', input => input.action === 'devices' ? accessList : input.action === 'pair' ? { origin: shedOrigin, code: 'example-code-4711', expires: now + 10 * minute, link: input.access === 'full' ? `${shedOrigin}/pair#code=example-code-4711` : undefined } : {});
  const offered = structuredClone(agents), linked = [structuredClone(connection)];
  await reply('/api/connectors/setup', input => input ? startTerminal(`${input.step}-${input.id}`, 'GitHub') : linked);
  await reply('/api/connectors', input => { if (!input) return [{ id: 'github', name: 'GitHub', description: 'Pushes branches and opens pull requests.', icon: null, builtIn: true, setup: true, enabled: true, actions: [], settings: [] }, ...added.map(connector => ({ description: null, icon: null, builtIn: false, setup: false, enabled: true, actions: [], settings: [], ...connector }))]; linked[0].state = 'login'; });
  await reply('/api/connections', () => ({ connectors: { github: { enabled: true, available: true, authenticated: true, detail: 'GitHub CLI installed and logged in.' }, ...Object.fromEntries(added.map(({ id }) => [id, { enabled: true, available: true, authenticated: true, detail: 'Loaded.' }])) } }));
  await reply('/api/connectors/plugins', () => added.map(({ id, name }) => ({ path: `/home/me/connectors/${id}`, id, name, loaded: true, error: null })));
  await reply('/api/devices/connection', ({ origin, id, on }) => Object.assign(state.devices.servers.find(server => server.origin === origin).connections.find(item => item.id === id), { on, state: !on ? 'off' : id === 'github' ? 'missing' : 'ready' }));
  await reply('/api/devices/screen', ({ origin, show }) => ({ url: `${origin}/pair${show ? `?show=${show}` : ''}#code=example` }));
  await reply('/api/providers/setup', () => offered);
  const there = structuredClone(agents); Object.assign(there[0], { state: 'ready', account: 'studio@example.test' });
  await reply('/there/*/api/providers/setup', () => there);
  await reply('/there/*/api/providers/signout', ({ id }) => { Object.assign(there.find(agent => agent.id === id), { state: 'login', account: null }); });
  await reply('/api/providers/signout', ({ id }) => { Object.assign(offered.find(agent => agent.id === id), { state: 'login', account: null }); });
  await reply('/api/providers', ({ id }) => { offered.find(agent => agent.id === id).state = 'login'; });
  const startTerminal = (id, name) => { const session = { id, name, profile: 'shell', status: 'running', activity: 'Running', createdAt: new Date().toISOString() }; state.sessions = [...state.sessions, session]; return session; };
  await reply('/api/providers/install', ({ id }) => startTerminal('install-' + id, 'Install'));
  await reply('/api/terminals', ({ profile }) => startTerminal('login-' + profile, 'Sign in'));
  await page.route('/api/terminals/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1), input = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (!input) return route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(terminalFrame(id))}\n\n` });
    if (input.input || input.close) calls.push([`/api/terminals/${id}`, input]);
    if (input.close) state.sessions = state.sessions.filter(session => session.id !== id);
    return route.fulfill({ json: { ok: true } });
  });
  const endTerminal = (id, exitCode, became) => { Object.assign(state.sessions.find(session => session.id === id), { status: 'exited', exitCode, result: `Exited with status ${exitCode}` }); if (became) [...offered, ...linked].find(agent => id.endsWith(agent.id)).state = became; };
  await reply('/api/devices/chats', () => ({ id: ids.fresh, chat: ids.fresh }));
  await reply('/api/devices/chats/*', () => ({ id: ids.fresh }));
  await reply('/api/devices/join', input => { state.devices.joining = { state: 'waiting', origin: input.origin, device: 'Shed', name: state.devices.self.name, number: '835', expires: now + 5 * minute }; return { joining: state.devices.joining }; });
  await reply('/api/devices/joining', () => { state.devices.joining = null; });
  await reply('/api/devices/forget', input => { state.devices.servers = state.devices.servers.filter(server => server.origin !== input.origin); return { left: true }; });
  await reply('/api/devices/diff', () => ({ diff: refundDiff, revision: 'abc', stale: false }));
  await reply('/api/devices/repository', ({ remote, action }) => {
    const copy = { remote, name: 'billing', state: 'cloning', step: 'Downloading', percent: 42, problem: null, project: 'billing' };
    state.devices.copies = action === 'forget' ? [] : [action === 'use' ? { ...copy, state: 'done' } : copy];
    return copy;
  });
  await reply('/api/devices/nearby', () => ({}));
  await reply('/api/devices/profile', () => ({}));
  await reply('/api/devices/open', ({ id }) => ({ id }));
  await reply('/api/shared/workflows**', () => ({ id: 'w1' }));
  await page.route('/api/shared/chats/*', route => {
    const id = route.request().url().split('/').at(-1), turns = [storedTurns, [{ ...changedTurn, ...turnChange }], [laptopTurn]].find(list => list[0].id === id), thread = sharedProfile.threads.find(item => item.id === id);
    return turns ? route.fulfill({ json: { ...thread, here: false, turns, missing: state.devices.copies?.some(copy => copy.state === 'done') ? [] : missing } }) : route.fulfill({ status: 404, json: { error: 'This chat is not on this device yet.' } });
  });
  return { state, calls, endTerminal };
}

// The test server is no desktop app, so app-only addresses open from inside the page.
export async function visit(page, path) {
  await page.goto('/');
  await page.locator('.desktop-shell').waitFor();
  await page.evaluate(address => { history.pushState(null, '', address); window.dispatchEvent(new PopStateEvent('popstate')); }, path);
}
