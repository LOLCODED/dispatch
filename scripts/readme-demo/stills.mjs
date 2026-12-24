import { join } from 'node:path';
import { frameHeaders } from '../../src/widgets.mjs';
import { widgetPage } from '../../src/widget-page.mjs';
import { shed } from '../../tests/e2e/devices-state.mjs';
import { signIn } from './seed.mjs';
import { terminalFrames } from './terminals.mjs';

const minute = 60_000, ago = minutes => new Date(Date.now() - minutes * minute).toISOString();
const usageId = '11111111-2222-4333-8444-555555555555', serverHost = 'home.example.test';
const repositories = { a1: 'player', a2: 'api', a3: 'notes', a4: 'site' };

const chat = (id, title, status, projectId, minutes, extra) => ({
  id, mode: 'live', kind: 'change', director: true, provider: 'claude', title, status, projectId, project: { name: repositories[projectId] ?? 'dispatch home' }, repositories: [], access: 'worktrees',
  createdAt: ago(minutes + 20), startedAt: ago(minutes + 19), finishedAt: status === 'ready' || status === 'blocked' ? ago(minutes) : null, ...extra,
});
const runs = () => [
  chat('a09', 'Compare two routers', 'ready', 'home', 1500, { kind: 'answer' }),
  chat('a08', 'Import notes from Markdown', 'ready', 'a3', 300, { provider: 'codex' }),
  chat('a07', 'Dock spacing on small phones', 'ready', 'a1', 95),
  chat('a06', 'Search that forgives typos', 'ready', 'a2', 60, { provider: 'codex' }),
  chat('a04', 'Weekly notes template', 'implementing', 'a3', 12, { provider: 'codex' }),
  chat('a03', 'Cover art cache', 'validating', 'a2', 9),
  chat('a02', 'Sync playlists between devices', 'blocked', 'a1', 4, { question: 'Which edit wins when two devices change the same playlist?' }),
];
const tasks = [{ id: 't1', kind: 'change', projectId: 'a4', title: 'Dark mode that follows the system', request: 'Dark mode that follows the system\n- Check the charts too', createdAt: ago(200) }];
const savedOnServer = [{ id: 't2', kind: 'change', title: 'Build the work left over from "Offline playback":', request: 'Build the work left over from "Offline playback":\n- Resume a download after sleep\n- Show how much space it takes', createdAt: ago(120) }];

const limit = (label, used, resets) => `<div class="row"><span>${label}</span><small>${used}% · resets ${resets}</small></div><div class="meter"><i style="width:${used}%"${used > 80 ? ' data-tone="attention"' : ''}></i></div>`;
const bars = [20, 35, 26, 50, 42, 14, 12, 38, 56, 46, 61, 37, 17, 41];
const usageHtml = `<style>.two{display:grid;grid-template-columns:1fr 1fr;gap:4px 28px}h2{margin:0 0 2px;font-size:13px}.bars{display:flex;align-items:flex-end;gap:5px;height:170px;margin-top:18px}.bars i{flex:1;border-radius:3px 3px 0 0;background:var(--primary)}</style>
<div class="two"><div><h2>Claude Code</h2>${limit('5-hour', 38, '16:00')}${limit('Weekly', 61, 'Monday')}</div><div><h2>Codex</h2>${limit('5-hour', 12, '17:30')}${limit('Weekly', 84, 'Friday')}</div></div>
<div class="bars">${bars.map(height => `<i style="height:${height * 2.6}px"></i>`).join('')}</div><div class="row"><small>Tokens, last 14 days</small><span></span><small>8.4M</small></div>`;

const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'].map(reasoningEffort => ({ reasoningEffort }));
const catalog = { models: [
  { provider: 'claude', model: 'opus', displayName: 'Opus', supportedReasoningEfforts: efforts }, { provider: 'claude', model: 'sonnet', displayName: 'Sonnet', supportedReasoningEfforts: efforts },
  { provider: 'codex', model: 'gpt-5.5-codex', displayName: 'GPT-5.5 Codex', supportedReasoningEfforts: efforts.slice(0, 4) },
] };
const terminal = (id, profile, name) => ({ id, profile, name, project: 'player', projectId: 'a1', status: 'running', activity: 'Running', access: 'standard', createdAt: ago(30) });

const preferences = values => ({
  ...values, 'desktop.home': [{ id: `made:${usageId}`, w: 4, h: 2 }, { id: 'workflows', w: 2, h: 1 }],
  'desktop.workspaces': [{ id: 'b1', name: 'Music', projectIds: ['a1', 'a2'] }],
  'desktop.sessions': { all: { current: 'c1', groups: [{ name: 'Player', focus: 'c1', tree: { a: 'c1', b: { a: 'c2', b: 'c3', ratio: 50, vertical: true }, ratio: 54, vertical: false } }, { name: 'Notes', focus: 'c4', tree: 'c4' }] } },
});

function exampleState(original) {
  const server = { ...shed, origin: `https://${serverHost}`, name: 'Home server', pages: true, connections: [], repositories: [] };
  return {
    ...original, desktop: true, homeProjectId: 'home', runs: runs(), tasks, board: { folders: [], items: {} }, activity: [], modelCatalog: catalog, accessMode: 'worktrees',
    projects: Object.entries(repositories).map(([id, name]) => ({ id, name, repositoryPath: `/code/${name}`, access: 'worktrees' })), modelDefault: { provider: 'claude', model: 'opus', effort: 'high', source: 'operator' },
    sessions: [terminal('c1', 'claude', 'Player'), terminal('c2', 'codex', 'Player'), terminal('c3', 'shell', 'Tests'), terminal('c4', 'claude', 'Notes')],
    widgets: [{ id: `made:${usageId}`, title: 'Provider usage', reads: [], runs: [], updatedAt: ago(500), allowed: true }],
    workflows: [{ id: 'w1', source: 'briefing', prompt: 'Morning briefing', trigger: 'schedule', times: ['08:30'], days: [0, 1, 2, 3, 4, 5, 6] }, { id: 'w2', source: 'briefing', prompt: 'Review my pull requests', trigger: 'schedule', times: ['09:00'], days: [1, 2, 3, 4, 5] }],
    shared: { state: 'local' }, devices: { ...original.devices, servers: [server], chats: [], nearby: [] }, preferences: { unset: [], values: preferences(original.preferences.values) },
  };
}

async function showExamples(page, url) {
  const state = exampleState(await (await page.request.get(`${url}/api/workspace`)).json());
  await page.route('**/api/workspace', route => route.fulfill({ json: route.request().url().includes('/there/') ? { ...state, tasks: savedOnServer } : state }));
  await page.route('**/api/settings', route => route.fulfill({ json: {} }));
  await page.route(`**/api/widgets/${usageId}?*`, route => route.fulfill({ body: widgetPage({ title: 'Provider usage', html: usageHtml }), headers: frameHeaders }));
  await page.route('**/api/terminals/c*', route => {
    const frame = terminalFrames[new URL(route.request().url()).pathname.split('/').at(-1)];
    return route.fulfill(route.request().method() === 'GET' ? { contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(frame)}\n\n` } : { json: {} });
  });
}

const wide = { width: 1360, height: 850 }, phone = { width: 390, height: 780 };
const shots = [
  { name: 'home', path: '/', size: wide },
  { name: 'work', path: '/#tasks', size: wide },
  { name: 'cli', path: '/sessions', size: wide },
  { name: 'message-box', path: '/', size: wide, open: page => page.getByLabel('Model', { exact: true }).click(), clip: { x: 264, y: 130, width: 1096, height: 610 } },
  { name: 'phone', path: '/', size: phone },
];

export async function takeStills(browser, { url, token }, assets) {
  for (const colorScheme of ['light', 'dark']) for (const { name, path, size, open, clip } of shots) {
    const context = await browser.newContext({ viewport: size, colorScheme, reducedMotion: 'reduce', deviceScaleFactor: 2, httpCredentials: signIn(token) }), page = await context.newPage();
    await showExamples(page, url);
    await page.goto(url + path);
    await page.waitForTimeout(2500);
    await open?.(page);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(assets, `dispatch-${name}-${colorScheme}.png`), animations: 'disabled', clip });
    await context.close();
    console.log(`docs/assets/dispatch-${name}-${colorScheme}.png`);
  }
}
