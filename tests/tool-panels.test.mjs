import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { BrowserEvidence } from '../src/browser-evidence.mjs';
import { claudeStream } from '../src/claude.mjs';
import { ClaudePanels } from '../src/claude-panels.mjs';
import { framedPage } from '../src/framed-page.mjs';
import { pagesOf } from '../src/page-export.mjs';
import { Shown, shownFiles } from '../src/shown.mjs';
import { panelPage, panelReach, panelUri } from '../src/tool-panels.mjs';
import { answerPanel } from '../web/lib/panel-host.mjs';

const uri = 'ui://trace/view.html', page = { uri, mimeType: 'text/html;profile=mcp-app', text: '<!doctype html><html><head></head><body>trace</body></html>', _meta: { ui: { csp: { resourceDomains: ['https://cdn.example.com', "https://x.com; script-src *", 'http://127.0.0.1:80'], connectDomains: ['wss://live.example.com', '*'] } } } };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-panels-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const evidence = new BrowserEvidence(dir), run = { id: 'a'.repeat(36), artifacts: [] }, { panels } = new Shown({ browserEvidence: evidence, engine: { store: { saveSoon() {} } } });
  return { run, keep: (more = {}, data = {}) => panels.keep(run, { name: 'mcp__my_trace__slow_request', ...more, panel: { page: Promise.resolve(page), input: { route: '/checkout' }, result: { content: [], structuredContent: { ms: 1840, note: '</script><b>' } }, ...data } }), read: ({ id }) => readFileSync(join(evidence.directory(run), `${id}.html`), 'utf8') };
}

test('a tool names its panel with a ui address only', () => {
  assert.equal(panelUri({ ui: { resourceUri: uri } }), uri); assert.equal(panelUri({ 'ui/resourceUri': uri }), uri);
  assert.equal(panelUri({ ui: { resourceUri: 'https://example.com' } }), null); assert.equal(panelUri(null), null);
});

test('a panel is kept with its data and reaches only real addresses the tool declared', async t => {
  const { run, keep, read } = setup(t), artifact = await keep();
  assert.deepEqual([artifact.name, artifact.panel], ['Slow request', { from: 'My trace', reach: { resources: ['https://cdn.example.com'], connections: ['wss://live.example.com'] } }]);
  const text = read(artifact), { headers, body } = framedPage(artifact, text), policy = headers['Content-Security-Policy'];
  assert.equal(body, text); assert.ok(text.indexOf('"ms":1840') < text.indexOf('<body>')); assert.ok(!text.includes('</script><b>'));
  assert.match(policy, /^sandbox allow-scripts; default-src 'none'/); assert.match(policy, /connect-src data: blob: wss:\/\/live\.example\.com;/); assert.doesNotMatch(policy, /127\.0\.0\.1|script-src \*|allow-same-origin/);
  assert.deepEqual(shownFiles(run)[0].panel, artifact.panel); assert.deepEqual(pagesOf([run]), []);
  assert.match(framedPage({ panel: { reach: { resources: ["https://a.com; img-src *"] } } }, '').headers['Content-Security-Policy'], /img-src data: blob: ;/);
});

test('a tool without a usable page leaves nothing in the chat', async t => {
  const { run, keep } = setup(t);
  assert.equal(await keep({}, { page: Promise.resolve(null) }), null); assert.equal(await keep({}, { page: Promise.resolve({ ...page, mimeType: 'image/png' }) }), null);
  assert.equal(await keep({}, { result: { content: [{ type: 'text', text: 'x'.repeat(2_000_001) }] } }), null); assert.deepEqual(run.artifacts, []);
  assert.match(panelPage('<p>hi</p>', '{}'), /^<script>.*<\/script><p>hi<\/p>$/); assert.deepEqual(panelReach({}), { resources: [], connections: [] });
});

function control(answers) {
  const asked = [], spawnProcess = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => asked.push('closed') });
    child.stdin.on('data', chunk => { for (const line of String(chunk).trim().split('\n')) { const { request_id: id, request } = JSON.parse(line), response = answers[request.subtype]; asked.push(request.subtype); child.stdout.write(`${JSON.stringify({ type: 'control_response', response: response ? { subtype: 'success', request_id: id, response } : { subtype: 'error', request_id: id, error: 'no' } })}\n`); } });
    return child;
  };
  return { asked, spawnProcess };
}

test('Claude is asked once per folder and server for its panels, and never about its own tools', async () => {
  const servers = [{ name: 'my trace', status: 'connected', tools: [{ name: 'slow_request', _meta: page._meta }, { name: 'trace', _meta: { ui: { resourceUri: uri } } }] }];
  const { asked, spawnProcess } = control({ initialize: {}, mcp_status: { mcpServers: servers }, mcp_read_resource: { contents: [page] } }), panels = new ClaudePanels({ spawnProcess }), where = { cwd: '/tmp', env: {} };
  assert.equal(panels.page('Bash', where), null); assert.equal(panels.page('mcp__dispatch__dispatch_show', where), null);
  assert.equal((await panels.page('mcp__my_trace__trace', where)).uri, uri); assert.equal(await panels.page('mcp__my_trace__slow_request', where), null);
  assert.deepEqual(asked, ['initialize', 'mcp_status', 'mcp_read_resource', 'closed']);
  assert.equal(await new ClaudePanels({ spawnProcess: control({}).spawnProcess }).page('mcp__my_trace__trace', where), null);
});

test('the stream passes on what the tool answered for its panel, not a failed call', () => {
  const events = [], stream = claudeStream({ sessionId: 's', onTool: event => events.push(event), panelOf: name => name === 'mcp__trace__slow' ? Promise.resolve(page) : null });
  const call = (id, failed) => { stream.consume({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'mcp__trace__slow', input: { route: '/' } }] } }); stream.consume({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '{"ms":1}', is_error: failed }] }, tool_use_result: { structuredContent: { ms: 1 } } }); };
  call('one', false); call('two', true);
  const [first, second] = events.filter(event => event.phase === 'completed');
  assert.deepEqual([first.panel.input, first.panel.result], [{ route: '/' }, { content: [{ type: 'text', text: '{"ms":1}' }], structuredContent: { ms: 1 } }]); assert.equal(second.panel, undefined);
});

test('a panel gets words into the message box and opens links only after a press', () => {
  const sent = [], host = pressed => ({ context: { theme: 'dark' }, pressed, onMessage: text => sent.push(text), onLink: url => sent.push(url), onMode: mode => mode });
  const say = { method: 'ui/message', params: { role: 'user', content: { type: 'text', text: 'Fix the slow one' } } }, link = url => ({ method: 'ui/open-link', params: { url } });
  assert.ok(answerPanel(say, host(false)).error); assert.ok(answerPanel(link('https://example.com'), host(false)).error); assert.ok(answerPanel(link('javascript:alert(1)'), host(true)).error);
  assert.deepEqual([answerPanel(say, host(true)), answerPanel(link('https://example.com'), host(true)), sent], [{ result: {} }, { result: {} }, ['Fix the slow one', 'https://example.com/']]);
  assert.equal(answerPanel({ method: 'tools/call', params: { name: 'delete' } }, host(true)).error.code, -32601); assert.equal(answerPanel({ method: 'ui/initialize' }, host(false)).result.hostContext.theme, 'dark');
});
