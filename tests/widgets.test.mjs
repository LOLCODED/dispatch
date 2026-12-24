import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewRequest } from '../src/briefing.mjs';
import { currentHome, defaultHome, moveWidget, nearestSpan, validHome, widgetRequest } from '../src/widget-layout.mjs';
import { widgetPage } from '../src/widget-page.mjs';
import { memo, parseStatus } from '../src/widget-sources.mjs';
import { widgetRoute, Widgets } from '../src/widgets.mjs';

const project = { id: 'p1', name: 'storefront' };

function fixture() {
  const saved = { home: defaultHome }, calls = [];
  const live = {
    engine: { store: { state: { runs: [] }, save() {} }, runs: [{ mode: 'live', createdAt: '2026-01-02T00:00:00Z', usage: { input: 10, output: 5 } }, { mode: 'live', createdAt: '2026-01-02T09:00:00Z' }] },
    projects: [project], savedProjects: () => [project],
    settingsRegistry: { get: () => saved.home, set: async (key, value) => { saved.home = value; } },
    connectors: {
      agentTools: (target, { readOnly }) => readOnly ? [{ name: 'tracker_sprint', description: 'Sprint items', inputSchema: {} }] : [],
      connectorOfTool: () => ({ name: 'Tracker' }),
      callTool: async (...args) => { calls.push(args); return { content: [{ type: 'text', text: '[{"id":1}]' }] }; },
    },
  };
  return { widgets: new Widgets(live), saved, calls, run: { id: 'r1', projectId: 'p1', project } };
}
const uuid = result => result.id.slice(5);

test('a new widget reaches Home only when the owner adds it', async () => {
  const { widgets, saved, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Sprint', html: '<p>Hi</p>', reads: [{ source: 'tracker_sprint', args: { team: 'web' } }] });
  assert.equal(made.onHome, false);
  assert.throws(() => widgets.call(run, { action: 'arrange', home: [{ id: made.id }] }), /has not added/);
  await assert.rejects(widgets.read(uuid(made), 'tracker_sprint'), /Allow what this widget reads/);
  await widgets.add(uuid(made));
  assert.deepEqual(saved.home.at(-1), { id: made.id, w: 2, h: 1 });
  assert.deepEqual(widgets.catalog()[0].reads, [{ source: 'tracker_sprint', label: 'Tracker: tracker sprint', own: false, timed: true }]);
});

test('a widget reads only what it declared, with its saved arguments and read-only access', async () => {
  const { widgets, calls, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Sprint', html: '<p>Hi</p>', reads: [{ source: 'tracker_sprint', args: { team: 'web' } }] });
  await widgets.add(uuid(made));
  assert.deepEqual(await widgets.read(uuid(made), 'tracker_sprint'), [{ id: 1 }]);
  assert.deepEqual([calls[0][2], calls[0][3].readOnly], [{ team: 'web' }, true]);
  await assert.rejects(widgets.read(uuid(made), 'usage'), /did not ask/);
  assert.throws(() => widgets.call(run, { action: 'save', title: 'Bad', html: '', reads: [{ source: 'constructor' }] }), /Unknown source/);
});

const both = { chats: 2, inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 };

test('changing what a widget reads asks the owner again, changing its look does not', async () => {
  const { widgets, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Tokens', html: '<p>1</p>', reads: [{ source: 'usage' }] });
  await widgets.add(uuid(made));
  widgets.call(run, { action: 'save', id: made.id, html: '<p>2</p>' });
  assert.equal(widgets.catalog()[0].allowed, true);
  assert.deepEqual(await widgets.read(uuid(made), 'usage'), [{ day: '2026-01-02', ...both, providers: { codex: both }, models: { default: both }, projects: { None: both } }]);
  widgets.call(run, { action: 'save', id: made.id, reads: [{ source: 'usage' }, { source: 'chats' }] });
  assert.equal(widgets.catalog()[0].allowed, false);
  await assert.rejects(widgets.read(uuid(made), 'usage'), /Allow/);
});

test('a chat can rearrange Home, and deleting a widget takes it off', async () => {
  const { widgets, saved, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Tokens', html: '<p>1</p>' });
  await widgets.add(uuid(made));
  await widgets.call(run, { action: 'arrange', home: [{ id: made.id, w: 3 }, { id: 'terminal' }] });
  assert.deepEqual(saved.home, [{ id: made.id, w: 3, h: 1 }, { id: 'terminal', w: 4, h: 2 }]);
  assert.throws(() => widgets.call(run, { action: 'arrange', home: [{ id: 'terminal' }, { id: 'terminal' }] }), /each once/);
  const result = await widgetRoute(widgets, { method: 'POST' }, `/api/widgets/${uuid(made)}/delete`, async () => ({}));
  assert.deepEqual([result, saved.home.length, widgets.items.length], [[200, { deleted: true }], 1, 0]);
});

test('Home layouts are validated, moved and sized in whole steps', () => {
  assert.ok(validHome(defaultHome));
  assert.ok(!validHome([{ id: 'terminal', w: 5, h: 1 }]));
  assert.ok(!validHome([{ id: 'toString', w: 2, h: 1 }]));
  const items = ['a', 'b', 'c'].map(id => ({ id }));
  assert.deepEqual(moveWidget(items, 'a', 'c').map(item => item.id), ['b', 'c', 'a']);
  assert.equal(moveWidget(items, 'a', 'missing'), items);
  const older = [{ id: 'needs', w: 2, h: 1 }, { id: 'terminal', w: 4, h: 2 }];
  assert.ok(validHome(older));
  assert.deepEqual(currentHome(older), [older[1]]);
  assert.deepEqual([nearestSpan('w', 3.4), nearestSpan('w', 9), nearestSpan('h', 0.2)], [3, 6, 1]);
});

test('asking for a widget is a Home request unless it names a repository', () => {
  assert.ok(widgetRequest('Make a widget with my sprint tickets'));
  assert.ok(widgetRequest('move the terminal widget to the top'));
  assert.ok(!widgetRequest('Add a widget to the storefront checkout page', ['Storefront']));
  assert.ok(widgetRequest('/widget storefront orders', ['Storefront']));
  assert.ok(!widgetRequest('/widgets-old notes'));
  assert.ok(!widgetRequest('Why does the widget flicker?'));
  assert.ok(!reviewRequest({ kind: 'answer', input: 'Remove the ready for review widget' }));
});

test('a widget title cannot add markup to its page', () => {
  assert.ok(!widgetPage({ title: '</title><script>x()</script>', html: '' }).includes('<script>x()'));
});

test('the providers source has what Settings, Usage shows, and widgets share one slow read', async () => {
  const { widgets, run } = fixture(), windows = [{ label: 'Weekly', usedPercent: 41, resetsAt: '2026-01-05T00:00:00Z' }];
  let asked = 0;
  widgets.live.providerLimits = async () => { asked++; return { claude: { available: true, plan: 'max', windows, source: 'live' }, codex: null }; };
  Object.assign(widgets.live.engine.runs[0], { provider: 'claude' });
  const { samples } = await widgets.call(run, { action: 'sample', reads: [{ source: 'providers' }] }), [claude, codex] = samples[0].data;
  assert.deepEqual([claude.name, claude.plan, claude.limits.windows, claude.totals.input], ['Claude Code', 'max', windows, 10]);
  assert.deepEqual([codex.on, codex.limits.available, codex.totals.runs], [true, false, 1]);
  await widgets.call(run, { action: 'sample', reads: [{ source: 'providers' }] });
  assert.equal(asked, 1);
});

test('one source can be read twice under two names, with checked arguments', async () => {
  const { widgets, run } = fixture(), reads = [{ source: 'usage', args: { days: 7 }, name: 'week' }, { source: 'usage', args: { days: 90 } }];
  widgets.live.engine.runs.push({ mode: 'live', createdAt: '2026-01-03T00:00:00Z' });
  const made = widgets.call(run, { action: 'save', title: 'Tokens', html: '<p>1</p>', reads: [{ ...reads[0], args: { days: 1 } }, reads[1]] });
  await widgets.add(uuid(made));
  assert.deepEqual([(await widgets.read(uuid(made), 'week')).length, (await widgets.read(uuid(made), 'usage')).length], [1, 2]);
  assert.throws(() => widgets.call(run, { action: 'save', title: 'Twice', html: '', reads: [reads[1], reads[1]] }), /own name/);
  for (const args of [{ days: 0 }, { days: '7' }, { path: 1 }]) assert.throws(() => widgets.call(run, { action: 'save', title: 'Bad', html: '', reads: [{ source: 'usage', args }] }), /not valid/);
});

test('a sample is cut to size, keeps other reads when one fails, and hides this device from other computers', async () => {
  const { widgets, run } = fixture();
  widgets.connect({ devices: async () => ({ self: { name: 'Home PC' }, servers: [] }), terminals: () => { throw new Error('No terminals.'); } });
  widgets.live.engine.runs.push(...Array.from({ length: 300 }, (_, index) => ({ mode: 'live', id: `r${index}`, title: 'x'.repeat(200), createdAt: '2026-01-02T00:00:00Z' })));
  const reads = [{ source: 'devices' }, { source: 'terminals' }, { source: 'runs' }], { samples } = await widgets.call(run, { action: 'sample', reads });
  assert.deepEqual([samples[0].data[0].name, samples[1].data.error, samples[2].cut], ['Home PC', 'No terminals.', true]);
  const away = await widgets.call({ ...run, remote: { stored: true } }, { action: 'sample', reads: reads.slice(0, 1) });
  assert.match(away.samples[0].data.error, /Only a chat on this device/);
});

test('a failed slow read is tried again, and a good one is kept for its time', async () => {
  let at = 0, reads = 0;
  const remember = memo(() => at);
  await assert.rejects(remember('a', 100, () => { throw new Error('no'); }));
  const read = () => remember('a', 100, () => ++reads);
  assert.deepEqual([await read(), await read()], [1, 1]);
  at = 101;
  assert.equal(await read(), 2);
});

test('git status is read into numbers a widget can show', () => {
  assert.deepEqual(parseStatus('# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n1 .M N... a.js\n? b.js\n'), { branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, changedFiles: 2 });
  assert.deepEqual(parseStatus('# branch.head (detached)\n'), { branch: '(detached)', upstream: null, ahead: null, behind: null, changedFiles: 0 });
});

test('a chat in a widget has its own name, not its answer', async () => {
  const { widgets, run } = fixture();
  widgets.live.engine.store.state.runs.push({ id: 'c1', mode: 'live', kind: 'answer', status: 'ready', title: 'Why is it slow?', summary: 'The **index** is missing.', createdAt: '2026-01-02T00:00:00Z', finishedAt: '2026-01-02T00:01:00Z' });
  const { samples } = await widgets.call(run, { action: 'sample', reads: [{ source: 'chats' }] }), [chat] = samples[0].data.readyForReview;
  assert.deepEqual([chat.title, chat.excerpt], ['Why is it slow?', 'The **index** is missing.']);
});
