import { chromium } from 'playwright';
import { guidePageHeaders, stepWords } from '../src/guide-page.mjs';
import { audit } from './page-audit.mjs';

const address = 'http://guide.invalid/', mostWords = { walkthrough: 400, other: 1500 };
const views = [{ name: 'computer', width: 900, height: 900 }, { name: 'phone', width: 390, height: 800 }];

// A busy computer makes Chromium refuse a picture now and then; the next try works.
const photograph = (subject, options) => subject.screenshot(options).catch(() => subject.screenshot(options));

async function open(browser, page, { width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', reducedMotion: 'reduce', deviceScaleFactor: 2 }), tab = await context.newPage(), problems = [];
  await context.route('**/*', route => route.request().url() === address ? route.fulfill({ headers: guidePageHeaders, body: page }) : route.abort());
  tab.on('pageerror', error => problems.push({ what: `The script failed: ${error.message.slice(0, 200)}` }));
  tab.on('console', message => { if (message.type() === 'error') problems.push({ what: message.text().replace(/\s+/g, ' ').slice(0, 220) }); });
  await tab.goto(address, { waitUntil: 'load', timeout: 15_000 });
  return { context, tab, problems };
}

// Plays every walkthrough the way a reader would and keeps a picture of each step.
async function play(tab, type) {
  const pictures = [], problems = [], tours = await tab.evaluate(() => (window.guideTours ?? []).map(tour => tour.steps.length));
  for (const [tour, steps] of tours.entries()) for (let step = 0; step < steps; step++) {
    const problem = await tab.evaluate(([one, two]) => Promise.race([guideTours[one].go(two), new Promise(done => setTimeout(done, 8000, 'The step did not finish'))]), [tour, step]);
    if (problem) problems.push({ what: `Step ${step + 1} does not work`, on: problem });
    const frame = tab.locator('.stage iframe').nth(tour);
    pictures.push({ tour, step, data: (await photograph(frame, type === 'png' ? { type } : { type, quality: 65 })).toString('base64') });
  }
  return { pictures, problems };
}

function wording({ stepWords: most, mostWords: words }) {
  const problems = [];
  for (const item of document.querySelectorAll('[data-tour] li')) { const { length } = item.textContent.trim().replace(/\s+/g, ' '); if (length > most) problems.push({ what: `Step has ${length} characters, at most ${most}. Show more, say less`, on: item.textContent.trim().slice(0, 40) }); }
  const main = document.querySelector('main').cloneNode(true); main.querySelectorAll('script,style,template,table,details,.stage').forEach(node => node.remove());
  const count = main.textContent.trim().split(/\s+/).length;
  const limit = document.querySelector('[data-tour]') ? words.walkthrough : words.other;
  if (count > limit) problems.push({ what: `${count} words. Keep it under ${limit}: pictures first, extras behind a details` });
  for (const section of document.querySelectorAll('[data-tour]')) if (!section.classList.contains('is-live')) problems.push({ what: 'A data-tour section needs a template and an ol with steps' });
  return problems;
}

// Opens what a reader would click open, and names what paper would still lose.
function prepare() {
  document.querySelectorAll('details').forEach(node => { node.open = true; });
  document.querySelectorAll('main [hidden]:not(.tour-done)').forEach(node => { node.hidden = false; });
  return [...document.querySelectorAll('main *')].filter(node => !node.closest('script,style,template,button,.stage,.tour-done,.screen-only,.pick') && [...node.childNodes].some(child => child.nodeType === 3 && child.data.trim()) && !(node.checkVisibility() && node.getClientRects().length))
    .map(node => ({ what: 'Would be missing from the PDF', on: node.textContent.trim().slice(0, 40) }));
}

async function look(browser, page, view) {
  const { context, tab, problems } = await open(browser, page, view), played = await play(tab, 'jpeg'), wide = view.name === 'computer';
  problems.push(...played.problems, ...await tab.evaluate(audit, !wide));
  const whole = (await photograph(tab, { type: 'jpeg', quality: 60, scale: 'css', fullPage: true })).toString('base64');
  if (wide) { problems.push(...await tab.evaluate(wording, { stepWords, mostWords })); await tab.emulateMedia({ media: 'print' }); problems.push(...await tab.evaluate(prepare)); }
  await context.close();
  return { name: view.name, problems: problems.map(({ what, on = '' }) => ({ what, on })), shots: [whole, ...(wide ? played.pictures.slice(0, 8).map(picture => picture.data) : [])] };
}

async function print(browser, page) {
  const { context, tab } = await open(browser, page, views[0]), { pictures } = await play(tab, 'png');
  await tab.evaluate(shots => { for (const { tour, step, data } of shots) { const image = new Image(); image.alt = ''; image.src = `data:image/png;base64,${data}`; guideTours[tour].items[step].append(image); } return Promise.all([...document.images].map(image => image.decode().catch(() => {}))); }, pictures);
  await tab.evaluate(prepare);
  const pdf = await tab.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true });
  await context.close();
  return pdf;
}

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { page, check } = JSON.parse(input), browser = await chromium.launch();
try { process.stdout.write(check ? JSON.stringify(await Promise.all(views.map(view => look(browser, page, view)))) : await print(browser, page)); }
finally { await browser.close(); }
