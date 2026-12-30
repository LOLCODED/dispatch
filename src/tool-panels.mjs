import { redact } from './redact.mjs';

const limits = { page: 6_000_000, data: 2_000_000, origins: 20, kept: 40 };
const pageType = /^text\/html(?:;|\+mcp|$)/i, origin = /^(?:https|wss):\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?$/i;
const originsIn = list => (Array.isArray(list) ? list : []).map(value => String(value).replace(/\/$/, '')).filter(value => origin.test(value)).slice(0, limits.origins);

// A tool names its panel in its description, the way the MCP Apps standard says. The flat name is the older one.
export function panelUri(meta) {
  const uri = meta?.ui?.resourceUri ?? meta?.['ui/resourceUri'];
  return typeof uri === 'string' && uri.startsWith('ui://') ? uri : null;
}

export function panelReach(content) {
  const csp = content?._meta?.ui?.csp;
  return { resources: originsIn(csp?.resourceDomains), connections: originsIn(csp?.connectDomains) };
}

export function panelHeaders({ reach = {} }) {
  const from = originsIn(reach.resources).join(' '), to = originsIn(reach.connections).join(' ');
  return {
    'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${from}; style-src 'unsafe-inline' ${from}; img-src data: blob: ${from}; media-src data: blob: ${from}; font-src data: ${from}; connect-src data: blob: ${to}; worker-src blob:; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  };
}

const bodyOf = content => typeof content?.text === 'string' ? content.text : typeof content?.blob === 'string' ? Buffer.from(content.blob, 'base64').toString('utf8') : '';

function dataFor({ input, result }) {
  const text = redact(JSON.stringify({ input: input ?? {}, result: result ?? { content: [] } }));
  if (text.length > limits.data) return null;
  try { JSON.parse(text); } catch { return null; }
  return text.replace(/</g, '\\u003c');
}

// What the tool was asked and what it answered travel inside the page, so the panel still works after the turn and on another device.
export function panelPage(html, data) {
  const start = `<script>parent.postMessage({ dispatch: 'panel', ...${data} }, '*');</script>`, head = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html), at = head ? head.index + head[0].length : 0;
  return html.slice(0, at) + start + html.slice(at);
}

const words = name => { const text = String(name).replace(/[_-]+/g, ' ').trim(); return text.charAt(0).toUpperCase() + text.slice(1); };

export class ToolPanels {
  constructor(shown) { this.shown = shown; }

  async keep(run, { name, server, input, panel }) {
    const content = await panel?.page, html = bodyOf(content);
    if (!html || html.length > limits.page || !pageType.test(content.mimeType ?? 'text/html') || (run.artifacts ?? []).filter(artifact => artifact.panel).length >= limits.kept) return null;
    const data = dataFor({ input: panel.input ?? input, result: panel.result }); if (!data) return null;
    const [, from, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [null, server ?? 'tool', name], text = panelPage(html, data);
    return this.shown.store(run, { name: words(tool), extension: '.html', size: Buffer.byteLength(text), text }, { panel: { from: words(from).slice(0, 60), reach: panelReach(content) } });
  }
}
