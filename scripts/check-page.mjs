import { chromium } from 'playwright';
import { frameThemes } from '../src/frame-tokens.mjs';
import { shownPage, shownPageHeaders } from '../src/shown-page.mjs';
import { audit } from './page-audit.mjs';

const address = 'http://page.invalid/';
const looks = [
  { name: 'chat', theme: 'dark', width: 700, height: 800, picture: true },
  { name: 'light', theme: 'light', width: 700, height: 800 },
  { name: 'phone', theme: 'dark', width: 380, height: 760, picture: true },
];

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
