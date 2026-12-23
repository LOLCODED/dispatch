import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { runProcess } from '../process.mjs';
import { connectorApi } from './api.mjs';
import { connectorEntry, loadConnector } from './plugins.mjs';
import { readStorage } from './storage.mjs';

const statusTimeoutMs = 10_000, testTimeoutMs = 300_000;
const skipped = new Set(['node_modules', '.git', 'dist']);
const secretName = /(token|password|api_?key)$/i, maybeSecret = /secret$/i;
const changes = /^(publish|upload|push|delete|remove|send|create|merge|deploy)(_|$)/;
const outsideAddress = /(?:src|href)\s*=\s*["']?https?:|@import\s|url\(\s*["']?https?:|\bfetch\(|new WebSocket\(/i;
const modalCall = /(?<![\w.$])(?:window\.)?(?:alert|confirm|prompt)\(/;
const problem = message => ({ level: 'problem', message });
const advice = message => ({ level: 'advice', message });

async function sources(folder) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  const files = entries.filter(entry => entry.isFile() && /\.m?js$/.test(entry.name)).map(entry => join(entry.parentPath, entry.name));
  return files.filter(file => !relative(folder, file).split(sep).some(part => skipped.has(part)));
}

const importsOf = code => [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.[^'"]*)['"]/g)].map(match => match[1]);

// Follows the entry's own imports: tests and scripts beside it are not part of what dispatch loads.
export async function outsideImports(folder) {
  const root = resolve(folder), queue = [await connectorEntry(root)], seen = new Set(queue), found = [];
  for (const file of queue) {
    for (const path of importsOf(await readFile(file, 'utf8'))) {
      const target = resolve(dirname(file), path);
      if (!target.startsWith(root + sep)) found.push(problem(`${relative(root, file)} imports ${path}, outside its folder. Use only the dispatch object it is given.`));
      else if (!seen.has(target) && /\.m?js$/.test(target)) { seen.add(target); queue.push(target); }
    }
  }
  return found;
}

export function reviewActions(connector, readme) {
  return Object.entries(connector.actions).flatMap(([id, action]) => [
    ...(action.access === 'read' ? Object.keys(action.tools ?? {}).filter(name => changes.test(name)).map(name => problem(`Tool ${name} sounds like it changes something, but its action ${id} is a read, so it starts on. Make it a write action or rename it.`)) : []),
    ...(!action.description?.trim() ? [advice(`Action ${id} has no description, so its switch does not say what it allows.`)] : []),
    ...(readme && !readme.includes(action.label) ? [advice(`README.md does not mention the switch "${action.label}".`)] : []),
  ]);
}

export const reviewSettings = connector => Object.entries({ ...connector.settings, ...connector.databaseOptions })
  .filter(([, spec]) => spec.type === 'string' && !spec.secret)
  .flatMap(([key]) => secretName.test(key) ? [problem(`Setting ${key} looks like a secret but is not marked secret: true.`)]
    : maybeSecret.test(key) ? [advice(`Setting ${key}: if it holds the secret itself, not its name, mark it secret: true.`)] : []);

export function reviewViews(connector) {
  return Object.entries(connector.ui ?? {}).flatMap(([id, { html }]) => [
    ...(outsideAddress.test(html) ? [problem(`Screen ${id} loads something from the network, which dispatch blocks. Put it in the HTML or ask an action for it.`)] : []),
    ...(modalCall.test(html) ? [problem(`Screen ${id} opens a browser dialog, which dispatch blocks.`)] : []),
    ...(!html.includes('appearance') ? [problem(`Screen ${id} ignores dispatch's appearance message, so it will not follow light and dark.`)] : []),
  ]);
}

const missingTools = connectorApi({ runProcess: (command, args, options) => runProcess(join('/nonexistent', command), args, options) });

async function withoutNetwork(action) {
  const { fetch } = globalThis;
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  try { return await action(); } finally { globalThis.fetch = fetch; }
}

const expired = ms => new Promise((_, reject) => { setTimeout(() => reject(new Error(`it took over ${ms / 1000} seconds`)), ms).unref(); });

export async function reviewStatus(connector, timeoutMs = statusTimeoutMs) {
  if (!connector.status) return [advice('There is no status function, so Settings cannot say whether it is ready.')];
  try {
    const status = await withoutNetwork(() => Promise.race([connector.status(), expired(timeoutMs)]));
    if (typeof status?.available !== 'boolean') return [problem('status() must answer { available: true or false } when its tool or service is missing.')];
    return status.available && status.authenticated !== false ? [advice('status() says it is ready with no tools and no network. Check that this is true.')] : status.detail?.trim() ? [] : [problem('status() does not say what is wrong when its tool or service is missing. Add a detail.')];
  } catch (error) { return [problem(`status() must answer when its tool or service is missing, but ${error.message}.`)]; }
}

// A failure is fine here, since its tool is missing; an answer dispatch cannot show is not.
export async function reviewStorage(connector, timeoutMs = statusTimeoutMs) {
  const list = Object.values(connector.actions).map(action => action.hooks?.['storage.list']).find(Boolean);
  if (!list) return [];
  const settings = Object.fromEntries(Object.entries(connector.settings ?? {}).map(([key, spec]) => [key, spec.default]));
  const answer = await withoutNetwork(() => Promise.race([Promise.resolve().then(() => list({ settings, memory: {}, remember: () => {} })), expired(timeoutMs)])).then(value => ({ value }), error => ({ error }));
  if (answer.error) return answer.error.message?.trim() ? [] : [problem('storage.list fails without saying why.')];
  try { readStorage(answer.value); return []; } catch (error) { return [problem(`storage.list answers something dispatch cannot show: ${error.message}.`)]; }
}

async function reviewTests(folder, execute) {
  const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8').catch(() => '{}'));
  if (!(await sources(folder)).some(file => /\.test\.m?js$/.test(file))) return [problem('It has no tests. Add test/<name>.test.mjs.')];
  const [command, args] = manifest.scripts?.test ? ['npm', ['test']] : [process.execPath, ['--test']];
  const result = await execute(command, args, { cwd: folder, timeoutMs: testTimeoutMs });
  return result.exitCode === 0 ? [] : [problem(`Its tests ${result.timedOut ? 'did not finish' : 'fail'}:\n${result.output.trim().split('\n').slice(-15).join('\n')}`)];
}

// Loads the connector and runs its tests, so it runs the folder's code just as adding it would.
export async function checkConnector(path, { execute = runProcess } = {}) {
  const folder = resolve(path), readme = await readFile(join(folder, 'README.md'), 'utf8').catch(() => '');
  let connector;
  try { connector = await loadConnector(folder, { api: missingTools }); }
  catch (error) { return { name: null, findings: [problem(`It does not load: ${error.message}`)] }; }
  const findings = [
    ...await outsideImports(folder), ...(!readme ? [problem('There is no README.md saying what it does and what each switch allows.')] : []),
    ...reviewActions(connector, readme), ...reviewSettings(connector), ...reviewViews(connector),
    ...await reviewStatus(connector), ...await reviewStorage(connector), ...await reviewTests(folder, execute),
  ];
  return { name: connector.name, findings };
}
