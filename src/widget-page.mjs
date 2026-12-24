export const frameKit = `*{box-sizing:border-box}html,body{height:100%}body{margin:0;padding:0 14px 12px;overflow:auto;background:transparent;color:var(--foreground);font:13.5px/1.5 ui-sans-serif,-apple-system,"Segoe UI",sans-serif}
ul{list-style:none;margin:0;padding:0}.row{display:flex;align-items:center;gap:10px;width:100%;padding:6px 0;border:0;background:none;color:inherit;font:inherit;text-align:left}.row+.row,li+li>.row{border-top:1px solid var(--border)}button.row{cursor:pointer}button.row:hover{color:var(--success)}
.row>span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}small,.muted{color:var(--muted-foreground);font-size:12px}.dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--muted-foreground)}
.dot[data-tone=attention]{background:var(--attention)}.dot[data-tone=active]{background:var(--active)}.dot[data-tone=success]{background:var(--success)}.dot[data-tone=danger]{background:var(--danger)}.meter{height:6px;border-radius:3px;background:var(--secondary);overflow:hidden}.meter>i{display:block;height:100%;border-radius:3px;background:var(--success)}.meter>i[data-tone=attention]{background:var(--attention)}.meter>i[data-tone=danger]{background:var(--danger)}.big{font-size:26px;font-weight:640;letter-spacing:-.03em}`;

const bridge = `(() => {
  const waiting = new Map(), watched = []; let count = 0;
  const send = message => parent.postMessage({ dispatch: 'widget', ...message }, '*');
  addEventListener('message', event => {
    if (event.source !== parent) return;
    const { type, id, data, error, tokens, theme, sources } = event.data ?? {};
    if (type === 'appearance') { for (const [name, value] of Object.entries(tokens)) document.documentElement.style.setProperty('--' + name, value); document.documentElement.style.colorScheme = theme; }
    if (type === 'refresh') watched.filter(item => sources.includes(item.source)).forEach(item => item.run());
    if (type === 'data' && waiting.has(id)) { const { resolve, reject } = waiting.get(id); waiting.delete(id); error ? reject(new Error(error)) : resolve(data); }
  });
  const read = source => new Promise((resolve, reject) => { const id = String(++count); waiting.set(id, { resolve, reject }); send({ type: 'read', id, source }); });
  window.dispatch = { read, chat: text => send({ type: 'chat', text: String(text) }), open: id => send({ type: 'open', id: String(id) }),
    watch(source, show, fail = () => {}) { const run = () => read(source).then(show, fail); watched.push({ source, run }); run(); } };
  send({ type: 'ready' });
})();`;

export const widgetPage = ({ title, html }) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title.replace(/[<&]/g, ' ')}</title><style>${frameKit}</style><script>${bridge}</script><body>${html}</body></html>`;

export const widgetGuide = `Write html as body content only: markup, one <style> and one <script>. It runs in a sealed frame with no network, storage, files or logins; images must be inline SVG or data URLs. dispatch draws the card and title, so do not repeat the title.
Data: read the whole source list before saying something is not available, and combine sources when that makes the widget more useful. Call sample with the reads you want first and build for the values it returns. Then declare them in reads, and in the script call dispatch.watch(source, data => {...}, error => {...}). It runs at once and again as the data changes, or every few minutes. Args are fixed, declared in reads. To read one source twice, give each a name and watch that.
Provider or plan usage means the providers source (limits with reset times, and totals), with usage for the days.
Actions, only from a click: dispatch.open(chatId) opens a chat. dispatch.chat(text) puts text in the operator's composer, and they send it.
Put data on the page with textContent, never innerHTML. Handle loading, empty and error states in a few words.
Look: use the provided classes row, dot (data-tone attention, active, success or danger), muted, big and meter (<div class="meter"><i style="width:40%"></i></div>, data-tone on the i), and the colours var(--foreground), --muted-foreground, --border, --card, --secondary, --primary, --attention, --active, --success, --danger. No other colours. A widget is about 320 by 180 pixels at its smallest and scrolls.`;
