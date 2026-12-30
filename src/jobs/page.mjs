import { frameKit } from '../widget-page.mjs';

const bridge = `(() => {
  let show = () => {}, last = null;
  const send = message => parent.postMessage({ dispatch: 'job', ...message }, '*');
  const broke = error => send({ type: 'broken', message: String(error?.message ?? error).slice(0, 300) });
  addEventListener('error', event => broke(event.error ?? event.message));
  addEventListener('unhandledrejection', event => broke(event.reason));
  addEventListener('message', event => {
    if (event.source !== parent) return;
    const { type, tokens, theme, job } = event.data ?? {};
    if (type === 'appearance') { for (const [name, value] of Object.entries(tokens)) document.documentElement.style.setProperty('--' + name, value); document.documentElement.style.colorScheme = theme; }
    if (type === 'job') { last = job; show(job); send({ type: 'drawn' }); }
  });
  window.dispatch = { job(draw) { show = draw; if (last) draw(last); }, chat: text => send({ type: 'chat', text: String(text) }) };
  addEventListener('DOMContentLoaded', () => send({ type: 'ready' }));
})();`;

export const jobPage = ({ name, html }) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${name.replace(/[<&]/g, ' ')}</title><style>${frameKit}</style><script>${bridge}</script><body>${html}</body></html>`;
