import { readFileSync } from 'node:fs';
import { frameThemes } from './frame-tokens.mjs';
import { frameKit } from './widget-page.mjs';

const board = readFileSync(new URL('./shown-board.js', import.meta.url), 'utf8');

const extra = 'body{padding:16px}h1,h2,h3,p{margin:0 0 .6em;line-height:1.35}h1{font-size:20px}h2{font-size:16px}h3{font-size:14px}img,video,canvas,svg{max-width:100%}button{padding:7px 14px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:inherit;font:inherit;cursor:pointer}button.primary{border-color:var(--primary);background:var(--primary);color:var(--primary-foreground)}.card{padding:14px;border:1px solid var(--border);border-radius:8px;background:var(--card)}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid var(--border);text-align:left}code,pre{font-family:var(--mono)}';
const bridge = `(() => {
  const send = message => parent.postMessage({ dispatch: 'shown', ...message }, '*');
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'appearance') return;
    for (const [name, value] of Object.entries(event.data.tokens)) document.documentElement.style.setProperty('--' + name, value);
    document.documentElement.style.colorScheme = event.data.theme;
    dispatchEvent(new Event('dispatch-theme'));
  });
  window.dispatch = { answer: (text, data) => send({ type: 'answer', text: String(text), ...(data !== undefined && { data: JSON.stringify(data, null, 1) }) }) };
  addEventListener('DOMContentLoaded', () => new ResizeObserver(() => send({ type: 'height', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body));
  addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented) send({ type: 'leave' }); });
  send({ type: 'ready' });
})();`;
const kitFor = (html, script = bridge) => `<style>${frameKit}html,body{height:auto}${extra}</style><script>${script}</script>${html.includes('dispatch.board') ? `<script>${board}</script>` : ''}`;
const coloursOf = theme => `color-scheme:${theme};${Object.entries(frameThemes[theme]).map(([name, value]) => `--${name}:${value}`).join(';')}`;
const ownColours = `<style>:root{${coloursOf('light')}}@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${coloursOf('dark')}}}:root[data-theme=dark]{${coloursOf('dark')}}body{background:var(--background)}</style>`;
const alone = `window.dispatch = { answer() {} }; matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => dispatchEvent(new Event('dispatch-theme')));`;

// The kit goes first, so whatever the page styles itself wins.
function withKit(html, kit, title = '') {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + kit + html.slice(head.index + head[0].length);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${title && `<title>${title.replace(/[<&]/g, ' ')}</title>`}${kit}<body>${html}</body></html>`;
}

export const shownPage = html => withKit(html, kitFor(html));
// The same page outside dispatch: it brings both themes, and answering does nothing because nobody is asking.
export const standalonePage = (html, title) => withKit(html, kitFor(html, alone) + ownColours, title);

export const shownPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
};

export const pageGuide = `A page is one HTML file, or html given directly. It may be anything you can build: a comparison, an annotated picture, a diagram, a chart, a clickable prototype, a tuning panel with sliders, a small playable game with canvas or WebGL.
It runs sealed: scripts run, but there is no network, storage or login. Files next to it (pictures, video, fonts, scripts, styles) work by relative src, href or url() and are packed in, up to 40 MB. Libraries must be local files too.
Answering: dispatch.answer(text), called from a click, fills in the operator's answer and they send it. With a question open, pass an option's label to pick it. Use it to return whatever they chose, tuned or drew, as text you can act on. dispatch.answer(text, data) also attaches data to the answer as a JSON file, for anything longer than a sentence.
Editing: dispatch.board('#hud', { width: 1920, height: 1080, grid: 8, palette: '#parts' }) turns the children of an element into pieces the operator can drag, resize, snap, duplicate, reorder, remove and undo, with a toolbar. Use it whenever they should arrange something: a screen, a game HUD, a level map, a diagram. Draw the pieces as they really look, give each a data-name you will recognise, and mark a background data-fixed. All options are optional: width and height are the real design size, scaled to fit, and children of the palette are dragged in as new pieces. It returns { layout(), add(node, { name, x, y, w, h }), undo(), redo(), selected(), answer(note) }, and onChange(layout) runs after each edit. board.answer() sends a summary with the whole layout, in design pixels and as fractions of the board.
Many things: never ask about them one by one. Put them all on one page: a grid to compare and mark, groups or tabs with a filter, a board to arrange, sliders beside a live preview. Start from your best proposal, so a single press is a fine answer, and send every choice in one dispatch.answer.
Look: the page already matches dispatch. Use plain h1-h3, p, table, button (class primary for the main one), and the classes card, grid, row, muted, big, meter and dot. Colours: var(--foreground), --background, --card, --secondary, --muted-foreground, --border, --primary, --primary-foreground, --attention, --active, --success, --danger. They follow light and dark. Show the operator's own product in its own colours.
What follows is advice, not a template. Invent the form that fits the question best, and leave the advice when you have a reason; only the check at the end is fixed.
Layout, the way dispatch does it: the thing itself first, at full width; then its controls; one primary button last, named for what it sends. One idea per row, 12 to 16 pixels between things, few borders. Show state with an icon or colour plus a word, keep labels to one to three words, and give every icon-only button a title. No hero, no gradients, no emoji, no decoration. Rows wrap: use .grid or flex-wrap, never a fixed page width.
Size: about 700 pixels wide in a chat and 380 on a phone, as tall as its body, with a full screen button. Full screen can be over 2000 pixels wide: unless the page is a canvas or a board, give the body a max-width and centre it. Give a canvas a fixed height. Nothing may depend on hover.
Check: call dispatch_show with preview: true first. You get pictures of it in a chat and on a phone, and a list of anything cut off, covered, unreadable or broken in light or dark. Fix what you see, then show it. A page with such problems, or one you never looked at, is sent back to you.`;
