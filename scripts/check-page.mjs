import { chromium } from 'playwright';
import { frameThemes } from '../src/frame-tokens.mjs';
import { shownPage, shownPageHeaders } from '../src/shown-page.mjs';

const address = 'http://page.invalid/';
const looks = [
  { name: 'chat', theme: 'dark', width: 700, height: 800, picture: true },
  { name: 'light', theme: 'light', width: 700, height: 800 },
  { name: 'phone', theme: 'dark', width: 380, height: 760, picture: true },
];

// Runs inside the page and names what a person could not see, read or press.
function audit(phone) {
  const problems = [], add = (what, node) => problems.push({ what, on: node ? label(node) : '' });
  const label = node => `<${node.localName}> “${(node.dataset?.name || node.getAttribute('aria-label') || node.innerText || node.id || '').trim().replace(/\s+/g, ' ').slice(0, 40)}”`;
  const all = document.createElement('style'); all.textContent = '*{pointer-events:auto!important}'; document.head.append(all);
  const rgb = value => { const [r, g, b, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number); return { r, g, b, a }; };
  const light = ({ r, g, b }) => [r, g, b].map(part => part / 255).map(part => part <= .03928 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4).reduce((sum, part, index) => sum + part * [.2126, .7152, .0722][index], 0);
  const contrast = (one, two) => { const [high, low] = [light(one), light(two)].sort((a, b) => b - a); return (high + .05) / (low + .05); };
  // A picture behind the text cannot be judged, a gradient is judged at its middle.
  const behind = node => {
    for (let at = node; at; at = at.parentElement) {
      const { backgroundColor, backgroundImage } = getComputedStyle(at);
      if (backgroundImage.includes('url(')) return null;
      const stops = (backgroundImage.match(/rgba?\([^)]+\)/g) ?? []).map(rgb).filter(stop => stop.a > .9);
      if (stops.length) return Object.fromEntries(['r', 'g', 'b'].map(part => [part, stops.reduce((sum, stop) => sum + stop[part], 0) / stops.length]));
      const colour = rgb(backgroundColor); if (colour.a > .9) return colour;
      if (colour.a > .05) return null;
    }
    return rgb(getComputedStyle(document.documentElement).getPropertyValue('--background').startsWith('#') ? getComputedStyle(document.body).backgroundColor : '');
  };
  const seen = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const textBox = node => { const range = document.createRange(), texts = [...node.childNodes].filter(child => child.nodeType === 3 && child.data.trim()); range.setStartBefore(texts[0]); range.setEndAfter(texts.at(-1)); return range.getBoundingClientRect(); };
  const nodes = [...document.body.querySelectorAll('*')].filter(node => !node.closest('svg,script,style,.board-bar') && seen(node));
  const spoken = nodes.filter(node => [...node.childNodes].some(child => child.nodeType === 3 && child.data.trim()));

  if (!nodes.some(node => node.matches('canvas,svg,img,video,input,button') || spoken.includes(node))) add('The page is empty.');
  if (document.documentElement.scrollWidth > innerWidth + 1) add('Wider than the screen, so it scrolls sideways', nodes.filter(node => node.getBoundingClientRect().right > innerWidth + 1).at(-1));
  for (const image of document.images) if (image.complete && !image.naturalWidth) add('Picture did not load', image);
  for (const node of spoken) {
    const box = textBox(node), style = getComputedStyle(node);
    if (!box.width || !box.height) continue;
    for (let at = node; at && at !== document.body; at = at.parentElement) {
      const how = getComputedStyle(at), edge = at.getBoundingClientRect(), slack = 2;
      if (['hidden', 'clip'].includes(how.overflowX) && (box.right > edge.right + slack || box.left < edge.left - slack) || ['hidden', 'clip'].includes(how.overflowY) && (box.bottom > edge.bottom + slack || box.top < edge.top - slack)) { add('Text is cut off', node); break; }
    }
    const outlined = style.textShadow !== 'none' || parseFloat(style.webkitTextStrokeWidth) > 0;
    const back = outlined ? null : behind(node), front = rgb(style.color);
    if (back && front.a > .9 && contrast(front, back) < 3) add(`Text is hard to read (contrast ${contrast(front, back).toFixed(1)}, needs 3)`, node);
    if (!node.closest('.board') && parseFloat(style.fontSize) < 10) add(`Text is only ${style.fontSize}`, node);
  }
  for (const node of nodes.filter(item => spoken.includes(item) || item.matches('button,input,select,textarea,a[href]'))) {
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (!node.matches('button,input,select,textarea,a[href]') && node.closest('button,label')) continue;
    if (box.right <= 0 || box.bottom + scrollY <= 0) { add('Is outside the page', node); continue; }
    if (x < 0 || x > innerWidth) continue;
    node.scrollIntoView({ block: 'center' });
    const now = node.getBoundingClientRect(), top = document.elementFromPoint(now.left + now.width / 2, now.top + now.height / 2);
    if (top && !node.contains(top) && !top.contains(node) && !top.closest('.board-mark')) add(`Is covered by ${label(top)}`, node);
    if (phone && node.matches('button,select,a[href]') && !node.closest('.board') && box.height < 24) add(`Is only ${Math.round(box.height)} px high on a phone`, node);
  }
  all.remove(); scrollTo(0, 0);
  return problems;
}

async function look(browser, html, { name, theme, width, height, picture }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme }), page = await context.newPage(), problems = [], tokens = frameThemes[theme];
  await context.route('**/*', route => route.request().url() === address ? route.fulfill({ headers: shownPageHeaders, body: shownPage(html) }) : route.abort());
  page.on('pageerror', error => problems.push({ what: `The script failed: ${String(error.message).slice(0, 200)}`, on: '' }));
  page.on('console', message => { if (message.type() === 'error') problems.push({ what: message.text().replace(/\s+/g, ' ').slice(0, 220), on: '' }); });
  await page.goto(address, { waitUntil: 'load', timeout: 15_000 });
  await page.evaluate(({ tokens: colours, theme: scheme }) => { for (const [key, value] of Object.entries(colours)) document.documentElement.style.setProperty(`--${key}`, value); document.documentElement.style.colorScheme = scheme; document.documentElement.style.background = colours.background; document.body.style.backgroundColor ||= colours.background; dispatchEvent(new Event('dispatch-theme')); }, { tokens, theme });
  await page.waitForTimeout(500);
  problems.push(...await page.evaluate(audit, width < 500));
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  if (picture) await page.setViewportSize({ width, height: Math.min(1400, Math.max(200, tall)) });
  const shot = picture ? (await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64') : null;
  await context.close();
  return { name, problems, shot };
}

let html = '';
for await (const chunk of process.stdin) html += chunk;
const browser = await chromium.launch();
try { process.stdout.write(JSON.stringify(await Promise.all(looks.map(view => look(browser, html, view))))); }
finally { await browser.close(); }
