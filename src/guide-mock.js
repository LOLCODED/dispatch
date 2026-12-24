// Runs inside the practice copy of a screen: marks what to use next, waits for it, and can do the earlier steps by itself.
(() => {
  const patience = 1500, visibleEnough = 2;
  let step = null, own = false, free = false;
  const send = message => parent.postMessage({ dispatch: 'mock', ...message }, '*');
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const settled = () => pause(60);
  const spot = document.createElement('div');
  spot.id = 'dispatch-spot'; spot.popover = 'manual';
  const style = document.createElement('style');
  style.textContent = `#dispatch-spot{position:fixed;inset:auto;margin:0;padding:0;border:0;overflow:visible;background:none;pointer-events:none;border-radius:8px;outline:3px solid #7fae12;outline-offset:3px;box-shadow:0 0 0 9999px rgb(18 24 16/.3)}
#dispatch-spot::before{content:"";position:absolute;inset:-6px;border-radius:12px;border:3px solid #b7d94d;animation:dispatch-pulse 1.5s ease-out infinite}#dispatch-spot[data-nudge]{animation:dispatch-nudge .3s}
#dispatch-spot b{position:absolute;top:calc(100% + 46px);left:var(--say,0);width:max-content;max-width:240px;padding:8px 14px;border:2px solid #202718;border-radius:10px;background:#b7d94d;color:#202718;font:700 15px/1.3 system-ui,sans-serif}#dispatch-spot[data-above] b{top:auto;bottom:calc(100% + 46px)}
#dispatch-spot svg{position:absolute;left:50%;width:34px;height:34px;margin-left:-17px;top:calc(100% + 10px);animation:dispatch-bob 1s ease-in-out infinite alternate}#dispatch-spot[data-above] svg{top:auto;bottom:calc(100% + 12px);rotate:180deg}
@keyframes dispatch-pulse{to{inset:-20px;opacity:0}}@keyframes dispatch-bob{to{translate:0 7px}}@keyframes dispatch-nudge{33%{translate:-6px}66%{translate:6px}}
@media(prefers-reduced-motion:reduce){#dispatch-spot,#dispatch-spot *,#dispatch-spot::before{animation:none!important}}`;
  spot.innerHTML = '<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M17 3 30 18h-8v13H12V18H4z" fill="#b7d94d" stroke="#202718" stroke-width="2" stroke-linejoin="round"/></svg><b></b>';
  const bubble = spot.lastElementChild;

  const find = ({ target }) => target ? document.querySelector(target) : null;
  const shown = node => { const box = node?.getBoundingClientRect(); return Boolean(box && box.width > visibleEnough && box.height > visibleEnough && node.checkVisibility({ opacityProperty: true, visibilityProperty: true })); };
  async function waitFor(wanted) { for (let left = patience; left > 0; left -= 50) { const node = find(wanted); if (shown(node)) return node; await pause(50); } return null; }
  function place() {
    const node = step && find(step);
    if (!shown(node)) { if (spot.matches(':popover-open')) spot.hidePopover(); return; }
    if (!spot.matches(':popover-open')) spot.showPopover();
    const { left, top, width, height, bottom } = node.getBoundingClientRect();
    Object.assign(spot.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    spot.toggleAttribute('data-above', bottom + 100 > innerHeight && top > 100);
    const wide = bubble.offsetWidth, middle = left + width / 2 - wide / 2;
    spot.style.setProperty('--say', `${Math.max(8, Math.min(middle, innerWidth - wide - 8)) - left}px`);
  }
  function setValue(node, value) {
    if (node.isContentEditable) node.textContent = value;
    else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value);
    for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
  }
  async function act(wanted) {
    const { action = 'click', value = '' } = wanted, node = action === 'look' ? null : await waitFor(wanted);
    if (action !== 'look' && !node) return false;
    own = true;
    try { if (action === 'click') node.click(); else if (action !== 'look') setValue(node, value); } finally { own = false; }
    await settled();
    return true;
  }
  async function show(wanted) {
    step = null; place();
    const node = wanted.target ? await waitFor(wanted) : null;
    if (wanted.target && !node) return `Nothing to see at ${wanted.target}`;
    node?.scrollIntoView({ block: 'center', inline: 'nearest' });
    step = wanted; free = false; bubble.textContent = wanted.say; bubble.hidden = !wanted.say; await settled(); place();
    if (!node || wanted.action === 'look') return null;
    const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top && !node.contains(top) && !top.contains(node) ? `${wanted.target} is covered by something else` : null;
  }
  const finish = () => { if (!step) return; step = null; place(); settled().then(() => send({ type: 'done' })); };
  const within = target => { const node = step && find(step); return Boolean(node && target instanceof Node && (node.contains(target) || [...node.labels ?? []].some(label => label.contains(target)))); };

  addEventListener('click', event => {
    if (own || free) return;
    // Between two steps nothing may be pressed, or the copy would run ahead of the arrow.
    if (!step || !within(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); spot.removeAttribute('data-nudge'); requestAnimationFrame(() => spot.setAttribute('data-nudge', '')); return; }
    if ((step.action ?? 'click') === 'click') setTimeout(finish);
  }, true);
  const typed = event => {
    if (own || !step || !['type', 'choose'].includes(step.action) || !within(event.target)) return;
    const said = event.target.value.trim().toLowerCase(), wanted = (step.value ?? '').trim().toLowerCase();
    if (said && (said === wanted || event.type === 'change' || event.key === 'Enter')) setTimeout(finish);
  };
  for (const type of ['input', 'change', 'keydown']) addEventListener(type, typed);
  addEventListener('submit', event => event.preventDefault(), true);
  addEventListener('scroll', place, true); addEventListener('resize', place);
  setInterval(() => { if (step && !document.hidden) place(); }, 250);
  addEventListener('message', async ({ source, data }) => {
    if (source !== parent) return;
    if (data?.type === 'run') {
      for (const earlier of data.before) if (!await act(earlier)) { send({ type: 'shown', problem: `Nothing to use at ${earlier.target}` }); return; }
      send({ type: 'shown', problem: await show(data.step) });
    }
    if (data?.type === 'do' && step) { const current = step; step = null; place(); await act(current); send({ type: 'done' }); }
    if (data?.type === 'free') { step = null; free = true; place(); }
  });
  addEventListener('DOMContentLoaded', () => { document.head.append(style); document.documentElement.append(spot); });
  addEventListener('load', () => send({ type: 'ready' }));
})();
