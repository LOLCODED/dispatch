import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewRequest } from '../src/briefing.mjs';
import { defaultHome, moveWidget, nearestSpan, validHome, widgetRequest } from '../src/widget-layout.mjs';
import { widgetPage } from '../src/widget-page.mjs';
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
  assert.deepEqual(widgets.catalog()[0].reads, [{ source: 'tracker_sprint', label: 'Tracker: tracker sprint', own: false }]);
});

test('a widget reads only what it declared, with its saved arguments and read-only access', async () => {
  const { widgets, calls, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Sprint', html: '<p>Hi</p>', reads: [{ source: 'tracker_sprint', args: { team: 'web' } }] });
  await widgets.add(uuid(made));
  assert.deepEqual(await widgets.read(uuid(made), 'tracker_sprint'), [{ id: 1 }]);
  assert.deepEqual([calls[0][2], calls[0][3].readOnly], [{ team: 'web' }, true]);
  await assert.rejects(widgets.read(uuid(made), 'usage'), /did not ask/);
  assert.throws(() => widgets.call(run, { action: 'save', title: 'Bad', html: '', reads: [{ source: 'constructor' }] }), /Unknown source/);
});

test('changing what a widget reads asks the owner again, changing its look does not', async () => {
  const { widgets, run } = fixture(), made = widgets.call(run, { action: 'save', title: 'Tokens', html: '<p>1</p>', reads: [{ source: 'usage' }] });
  await widgets.add(uuid(made));
  widgets.call(run, { action: 'save', id: made.id, html: '<p>2</p>' });
  assert.equal(widgets.catalog()[0].allowed, true);
  assert.deepEqual(await widgets.read(uuid(made), 'usage'), [{ day: '2026-01-02', chats: 2, inputTokens: 10, outputTokens: 5 }]);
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
  assert.ok(!validHome([{ id: 'needs', w: 5, h: 1 }]));
  assert.ok(!validHome([{ id: 'toString', w: 2, h: 1 }]));
  assert.deepEqual(moveWidget(defaultHome, 'needs', 'review').map(item => item.id), ['active', 'review', 'needs']);
  assert.equal(moveWidget(defaultHome, 'needs', 'missing'), defaultHome);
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
