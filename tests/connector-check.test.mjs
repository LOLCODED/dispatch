import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkConnector, reviewStatus, reviewViews } from '../src/connectors/check.mjs';

const good = `export default dispatch => ({ id: 'acme', name: 'Acme',
  status: async () => { const { exitCode, output } = await dispatch.runProcess('acme', ['--version']); return exitCode === 0 ? { available: true } : { available: false, detail: 'Install Acme. ' + output }; },
  actions: { read: { label: 'Read things', description: 'Reads.', access: 'read', tools: { list: { description: 'List.', inputSchema: { type: 'object' }, run: async () => ({}) } } } } });`;
const passing = `import test from 'node:test'; test('works', () => {});`;

async function folder(t, files) {
  const dir = await mkdtemp(join(tmpdir(), 'dispatch-check-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const all = { 'package.json': '{"type":"module"}', 'README.md': 'Read things', 'index.mjs': good, 'test/a.test.mjs': passing, ...files };
  for (const [name, content] of Object.entries(all)) if (content !== null) { await mkdir(dirname(join(dir, name)), { recursive: true }); await writeFile(join(dir, name), content); }
  return dir;
}
const problems = async dir => (await checkConnector(dir)).findings.filter(item => item.level === 'problem').map(item => item.message);

test('a sound connector passes, and so does the built-in one', async t => {
  assert.deepEqual(await checkConnector(await folder(t, {})), { name: 'Acme', findings: [] });
  assert.deepEqual(await problems(fileURLToPath(new URL('../src/connectors/github', import.meta.url))), []);
});

test('a delivery suggestion passes when it is one dispatch knows', async t => {
  const suggesting = delivery => good.replace("name: 'Acme',", `name: 'Acme', suggests: { delivery: '${delivery}' },`);
  assert.deepEqual((await checkConnector(await folder(t, { 'index.mjs': suggesting('push') }))).findings, []);
  assert.match((await problems(await folder(t, { 'index.mjs': suggesting('force') })))[0], /does not load: .*suggests supports delivery: pull-request or push/);
});

test('each broken rule is named', async t => {
  const cases = [
    [{ 'index.mjs': 'export default () => ({})' }, /does not load/],
    [{ 'index.mjs': `import '../${'x'}.mjs';\n${good}` }, /does not load/],
    [{ 'index.mjs': `import './lib.mjs';\n${good}`, 'lib.mjs': `export const late = () => import('../other.mjs');` }, /lib\.mjs imports \.\.\/other\.mjs, outside/],
    [{ 'README.md': null }, /no README/], [{ 'test/a.test.mjs': null }, /no tests/],
    [{ 'test/a.test.mjs': `import test from 'node:test'; test('breaks', () => { throw new Error('nope'); });` }, /tests fail:[^]*nope/],
    [{ 'index.mjs': good.replace('list: {', 'publish_game: {') }, /publish_game sounds like it changes/],
    [{ 'index.mjs': good.replace("actions: {", "settings: { apiToken: { label: 'Token', type: 'string' } }, actions: {") }, /apiToken looks like a secret/],
  ];
  for (const [files, expected] of cases) { const found = await problems(await folder(t, files)); assert.equal(found.length, 1, String(expected)); assert.match(found[0], expected); }
});

test('status must explain a missing tool instead of throwing, hanging or saying nothing', async () => {
  const levels = async (status, timeout) => (await reviewStatus({ status }, timeout)).map(item => item.message).join();
  assert.match(await levels(async () => { throw new Error('spawn ENOENT'); }), /spawn ENOENT/);
  assert.match(await levels(() => new Promise(() => {}), 20), /took over/);
  assert.match(await levels(async () => ({ available: false })), /Add a detail/);
  assert.match(await levels(async () => { await fetch('https://acme.example'); }), /fetch failed/);
  assert.equal(await levels(async () => ({ available: false, detail: 'Install Acme.' })), '');
});

test('screens may not use the network or dialogs, and must follow light and dark', () => {
  const review = html => reviewViews({ ui: { board: { html } } }).map(item => item.message).join();
  assert.match(review('<script src="https://cdn.example/x.js"></script>appearance'), /network/);
  assert.match(review('<script>if (confirm("Sure?")) go();</script>appearance'), /dialog/);
  assert.match(review('<p>Hi</p>'), /light and dark/);
  assert.equal(review('<a>link</a><script>onmessage = e => e.data.dispatch === "appearance"</script>'), '');
});
