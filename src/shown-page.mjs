import { frameKit } from './widget-page.mjs';

const extra = 'body{padding:16px}h1,h2,h3,p{margin:0 0 .6em;line-height:1.35}h1{font-size:20px}h2{font-size:16px}h3{font-size:14px}img,video,canvas,svg{max-width:100%}button{padding:7px 14px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:inherit;font:inherit;cursor:pointer}button.primary{border-color:var(--primary);background:var(--primary);color:var(--primary-foreground)}.card{padding:14px;border:1px solid var(--border);border-radius:8px;background:var(--card)}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid var(--border);text-align:left}code,pre{font-family:var(--mono)}';
const bridge = `(() => {
  const send = message => parent.postMessage({ dispatch: 'shown', ...message }, '*');
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'appearance') return;
    for (const [name, value] of Object.entries(event.data.tokens)) document.documentElement.style.setProperty('--' + name, value);
    document.documentElement.style.colorScheme = event.data.theme;
    dispatchEvent(new Event('dispatch-theme'));
  });
  window.dispatch = { answer: text => send({ type: 'answer', text: String(text) }) };
  addEventListener('DOMContentLoaded', () => new ResizeObserver(() => send({ type: 'height', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body));
  send({ type: 'ready' });
})();`;
const kit = `<style>${frameKit}html,body{height:auto}${extra}</style><script>${bridge}</script>`;

// The kit goes first, so whatever the page styles itself wins.
export function shownPage(html) {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + kit + html.slice(head.index + head[0].length);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${kit}<body>${html}</body></html>`;
}

export const shownPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
};

export const pageGuide = `A page is one HTML file, or html given directly. It may be anything you can build: a comparison, an annotated picture, a diagram, a chart, a clickable prototype, a tuning panel with sliders, a small playable game with canvas or WebGL.
It runs sealed: scripts run, but there is no network, storage or login. Files next to it (pictures, video, fonts, scripts, styles) work by relative src, href or url() and are packed in, up to 40 MB. Libraries must be local files too.
Answering: dispatch.answer(text), called from a click, fills in the operator's answer and they send it. With a question open, pass an option's label to pick it. Use it to return whatever they chose, tuned or drew, as text you can act on.
Look: the page already matches dispatch. Use plain h1-h3, p, table, button (class primary for the main one), and the classes card, grid, row, muted, big, meter and dot. Colours: var(--foreground), --background, --card, --secondary, --muted-foreground, --border, --primary, --primary-foreground, --attention, --active, --success, --danger. They follow light and dark. Show the operator's own product in its own colours.
The page is as tall as its body, about 700 pixels wide in a chat and 380 on a phone, and opens full screen. Give a canvas a fixed height. Put the thing itself first and keep words few.`;
