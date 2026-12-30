import { test, expect } from './fixtures.mjs';
import { alsoNarrowAndLight, desktopService, opened } from './desktop-service.mjs';

const spans = [['POST /checkout', 0, 1840], ['load cart', 12, 96], ['tax service', 110, 1420], ['first try', 110, 700], ['second try', 820, 710], ['save order', 1540, 240]];
const html = `<!doctype html><html><head><style>body{margin:0;padding:12px 16px;font:14px var(--font-sans,sans-serif);color:var(--color-text-primary,#000);background:var(--color-background-primary,#fff)}button{font:inherit;color:inherit;border:0;background:none;cursor:pointer}.line{display:grid;grid-template-columns:120px 1fr 70px;gap:12px;align-items:center;width:100%;padding:8px 0;text-align:left}.lane{height:14px;border-radius:3px;background:var(--color-background-tertiary)}.lane i{display:block;height:100%;border-radius:3px;background:var(--color-text-info)}.slow i{background:var(--color-text-danger)}small{text-align:right;color:var(--color-text-secondary)}</style></head><body><div id="lines"></div><p id="more">Press a line.</p><button id="ask">Ask to fix this</button> <button id="out">Open in the tool</button><script>
let next = 1; const waiting = new Map(), send = message => parent.postMessage({ jsonrpc: '2.0', ...message }, '*'), ask = (method, params) => new Promise(done => { waiting.set(next, done); send({ id: next++, method, params }); });
const dress = context => { for (const [name, value] of Object.entries(context.styles?.variables ?? {})) document.documentElement.style.setProperty(name, value); document.body.dataset.theme = context.theme; document.body.dataset.mode = context.displayMode; };
addEventListener('message', ({ data }) => { if (waiting.has(data.id)) { waiting.get(data.id)(data); waiting.delete(data.id); }
  if (data.method === 'ui/notifications/host-context-changed') dress(data.params);
  if (data.method === 'ui/notifications/tool-result') lines.innerHTML = data.params.structuredContent.spans.map(([name, from, ms]) => '<button class="line ' + (/tax|try/.test(name) ? 'slow' : '') + '"><span>' + name + '</span><span class="lane"><i style="margin-left:' + from / 18.4 + '%;width:' + ms / 18.4 + '%"></i></span><small>' + ms + ' ms</small></button>').join(''); });
lines.onclick = event => { more.textContent = event.target.closest('.line').innerText; };
document.getElementById('ask').onclick = () => ask('ui/message', { role: 'user', content: { type: 'text', text: 'Stop waiting for the tax service after 300 ms.' } });
out.onclick = async () => { more.textContent = JSON.stringify(await ask('tools/call', { name: 'delete_everything', arguments: {} })); };
ask('ui/initialize', { appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] }, clientInfo: { name: 'trace', version: '1' }, protocolVersion: '2026-01-26' }).then(({ result }) => { dress(result.hostContext); send({ method: 'ui/notifications/initialized' }); new ResizeObserver(() => send({ method: 'ui/notifications/size-changed', params: { height: document.documentElement.offsetHeight } })).observe(document.body); fetch('https://example.com').catch(() => { document.body.dataset.sealed = 'yes'; }); });
</script></body></html>`;

test('A panel that came with a tool works in the chat, and its words wait in the message box', { tag: '@run' }, async ({ browser }, info) => {
  const service = await desktopService(), { live, run } = service;
  try {
    live.recordTool(run, { id: 'one', name: 'mcp__monitoring__slow_request', phase: 'completed', output: '{}', panel: { page: Promise.resolve({ text: html, mimeType: 'text/html;profile=mcp-app' }), input: { route: '/checkout' }, result: { content: [], structuredContent: { spans } } } });
    await expect.poll(() => run.artifacts.some(artifact => artifact.panel)).toBe(true);
    const page = await opened(browser, service, `/chat/${run.id}`), panel = page.locator('.shown').filter({ hasText: 'from Monitoring' }), inside = page.frameLocator('iframe.tool-panel');
    await expect(inside.locator('.line')).toHaveCount(6); await expect(inside.locator('body')).toHaveAttribute('data-theme', 'dark'); await expect(inside.locator('body')).toHaveAttribute('data-sealed', 'yes');
    await expect.poll(async () => (await page.locator('iframe.tool-panel').boundingBox()).height).toBeGreaterThan(250);
    await inside.getByRole('button', { name: /tax service/ }).click(); await expect(inside.locator('#more')).toContainText('1420 ms');
    await page.screenshot({ animations: 'disabled', path: info.outputPath('panel.png') });
    await inside.getByRole('button', { name: 'Open in the tool' }).click(); await expect(inside.locator('#more')).toContainText('does not support');
    await panel.getByRole('button', { name: 'Full screen' }).click(); await expect(inside.locator('body')).toHaveAttribute('data-mode', 'fullscreen'); await panel.getByRole('button', { name: 'Exit full screen' }).click();
    await inside.getByRole('button', { name: 'Ask to fix this' }).click(); await expect(page.locator('.run-dock textarea')).toHaveValue('Stop waiting for the tax service after 300 ms.');
    await alsoNarrowAndLight(page, info, 'panel');
  } finally { await service.close(); }
});
