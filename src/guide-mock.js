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
  const veil = '0 0 0 9999px rgb(23 29 19/.26)', glow = size => `0 0 0 ${size}px rgb(199 236 87/.28),0 0 ${size * 4}px ${size}px rgb(199 236 87/.45)`;
  style.textContent = `#dispatch-spot{position:fixed;inset:auto;margin:0;padding:0;border:0;overflow:visible;background:none;pointer-events:none;border-radius:8px;outline:2px solid #c7ec57;outline-offset:3px;box-shadow:${glow(7)},${veil};animation:dispatch-breathe 2.2s ease-in-out 8}
#dispatch-spot[data-glide]{transition:left .38s cubic-bezier(.3,.8,.3,1),top .38s cubic-bezier(.3,.8,.3,1),width .38s cubic-bezier(.3,.8,.3,1),height .38s cubic-bezier(.3,.8,.3,1)}
#dispatch-spot[data-nudge]{animation:dispatch-nudge .3s}#dispatch-spot[data-away]{outline-color:transparent;box-shadow:${veil};animation:none}
#dispatch-spot p{all:unset;position:absolute;top:calc(100% + 16px);left:var(--say,0);display:flex;align-items:center;gap:10px;width:max-content;max-width:min(260px,calc(100vw - 16px));padding:9px 14px 9px 9px;border-radius:12px;background:#1d2319;color:#f7f9f1;font:600 14px/1.35 Inter,system-ui,sans-serif;box-shadow:0 1px 0 rgb(255 255 255/.12) inset,0 10px 28px rgb(18 24 16/.35);transition:opacity .2s,translate .3s cubic-bezier(.3,.8,.3,1)}
#dispatch-spot p::before{content:"";position:absolute;left:var(--tip,24px);top:-5px;width:12px;height:12px;margin-left:-6px;rotate:45deg;border-radius:3px;background:inherit}
#dispatch-spot[data-above] p{top:auto;bottom:calc(100% + 16px)}#dispatch-spot[data-above] p::before{top:auto;bottom:-5px}#dispatch-spot[data-away] p{opacity:0;translate:0 6px}
#dispatch-spot i{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:7px;background:#c7ec57;color:#1d2319;font:700 13px/1 Inter,system-ui,sans-serif}#dispatch-spot b{font-weight:600}
@keyframes dispatch-breathe{50%{box-shadow:${glow(11)},${veil}}}@keyframes dispatch-nudge{33%{translate:-6px}66%{translate:6px}}
@media(prefers-reduced-motion:reduce){#dispatch-spot,#dispatch-spot *{animation:none!important;transition:none!important}}`;
  spot.innerHTML = '<p><i></i><b></b></p>';
  const bubble = spot.firstElementChild, [number, words] = bubble.children;

  const find = ({ target }) => target ? document.querySelector(target) : null;
  const shown = node => { const box = node?.getBoundingClientRect(); return Boolean(box && box.width > visibleEnough && box.height > visibleEnough && node.checkVisibility({ opacityProperty: true, visibilityProperty: true })); };
  async function waitFor(wanted) { for (let left = patience; left > 0; left -= 50) { const node = find(wanted); if (shown(node)) return node; await pause(50); } return null; }
  const hide = () => { if (spot.matches(':popover-open')) spot.hidePopover(); };
  // A dialog that just opened lies above the marker until the marker is opened again.
  function glide() { if (spot.matches(':popover-open')) { hide(); spot.showPopover(); spot.setAttribute('data-glide', ''); setTimeout(() => spot.removeAttribute('data-glide'), 420); } }
  function place() {
    const node = step && find(step);
    if (!shown(node)) { if (free || step && !step.target) hide(); else spot.setAttribute('data-away', ''); return; }
    if (!spot.matches(':popover-open')) spot.showPopover();
    spot.removeAttribute('data-away');
    const { left, top, width, height, bottom } = node.getBoundingClientRect();
    Object.assign(spot.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    spot.toggleAttribute('data-above', bottom + 80 > innerHeight && top > 80);
    spot.style.borderRadius = getComputedStyle(node).borderRadius === '0px' ? '4px' : getComputedStyle(node).borderRadius;
    const wide = bubble.offsetWidth, middle = left + width / 2 - wide / 2;
    const start = Math.max(8, Math.min(middle, innerWidth - wide - 8));
    spot.style.setProperty('--say', `${start - left}px`);
    spot.style.setProperty('--tip', `${Math.max(16, Math.min(left + width / 2 - start, wide - 16))}px`);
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
    step = wanted; free = false; number.textContent = wanted.number; words.textContent = wanted.say; bubble.style.display = wanted.say ? '' : 'none'; await settled(); glide(); place();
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
