import { test, expect } from './fixtures.mjs';
import { clientDevices, openDevices, visit } from './devices-state.mjs';

const id = '20000000-0000-4000-8000-000000000009', at = '2026-01-02T09:01:00.000Z', burst = 70, burstMs = 300;
const run = streamingMessage => ({ id, mode: 'live', kind: 'answer', director: true, title: 'Explain the refund form', input: 'How does the form work?', status: 'implementing', provider: 'claude', sessionId: 'owner', projectId: 'billing', project: { name: 'billing' }, createdAt: at, finishedAt: null, events: [], interactions: [], checks: [], artifacts: [], streamingMessage });
const section = number => `The form asks for a **clear reason** in step ${number}, then \`checkReason\` reads it before anything is saved, so a refund never goes out without one.\n\nWhat happens next:\n- The API stores the reason with the refund.\n- The **owner** sees it in the list of refunds.\n\n`;
const answer = Array.from({ length: 6 }, (_, index) => section(index + 1)).join('') + 'That is all.';

async function writing(page, request) {
  await page.addInitScript(path => {
    const Native = window.EventSource;
    window.EventSource = function (url, options) {
      if (!String(url).endsWith(path)) return new Native(url, options);
      const source = { readyState: 1, close() {}, addEventListener() {} };
      window.say = item => source.onmessage?.({ data: JSON.stringify(item) });
      return source;
    };
    window.EventSource.CLOSED = 2;
  }, `/api/runs/${id}/events`);
  await openDevices(page, request, { devices: clientDevices({ servers: [], chats: [] }), shared: { state: 'local' }, desktop: { runs: [run('')] } });
  await page.route(`/api/runs/${id}/history`, route => route.fulfill({ json: [] }));
  await visit(page, `/chat/${id}`);
  await page.waitForFunction(() => window.say);
  await page.evaluate(item => window.say(item), run(''));
  await expect(page.locator('.conversation')).toBeVisible();
  await expect(page.locator('.reveal')).toHaveCount(0);
}

const watchFrames = page => page.evaluate(() => {
  const frames = window.frames = [], area = document.querySelector('.conversation');
  const look = () => {
    const text = area.querySelector('.streaming-message .markdown');
    frames.push({ at: performance.now(), length: text?.textContent.length ?? 0, headings: text?.querySelectorAll('h1, h2').length ?? 0, raw: /\*\*|`/.test(text?.textContent ?? ''), top: area.scrollTop, gap: area.scrollHeight - area.clientHeight - area.scrollTop });
    requestAnimationFrame(look);
  };
  look();
});

async function stream(page, from = 0, to = answer.length) {
  for (let end = from + burst; end < to + burst; end += burst) {
    await page.evaluate(item => window.say(item), run(answer.slice(0, end)));
    await page.waitForTimeout(burstMs);
  }
}
const steps = (frames, key) => frames.slice(1).map((frame, index) => frame[key] - frames[index][key]);

test('An answer being written only grows, and the page moves up with it without jumps', { tag: '@ui' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await writing(page, request);
  await watchFrames(page);
  await stream(page);
  await expect(page.locator('.streaming-message')).toContainText('That is all.');
  await expect.poll(() => page.evaluate(() => window.frames.at(-1).gap)).toBeLessThan(2);
  const frames = await page.evaluate(() => window.frames);
  const seen = { shrinks: steps(frames, 'length').filter(step => step < 0).length, headings: frames.filter(frame => frame.headings).length, raw: frames.filter(frame => frame.raw).length, back: steps(frames, 'top').filter(step => step < -1).length, jump: Math.max(...steps(frames, 'top').filter((_, index) => frames[index + 1].at - frames[index].at < 25)) };
  expect(seen).toMatchObject({ shrinks: 0, headings: 0, raw: 0, back: 0 });
  const line = await page.locator('.streaming-message p').first().evaluate(node => parseFloat(getComputedStyle(node).lineHeight));
  expect(seen.jump).toBeLessThan(line * 0.8);
});

test('Scrolling up while an answer is written stays there, and Latest follows it again', { tag: '@ui' }, async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await writing(page, request);
  const area = page.locator('.conversation'), top = () => area.evaluate(node => node.scrollTop), gap = () => area.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
  await page.evaluate(item => window.say(item), run(answer.slice(0, 1200)));
  await stream(page, 1200, 1350);
  await page.screenshot({ path: testInfo.outputPath('writing.png') });
  await area.hover();
  await page.mouse.wheel(0, -40);
  await page.waitForTimeout(250);
  const held = await top();
  await stream(page, 1350, 1600);
  expect(Math.abs(await top() - held)).toBeLessThan(2);
  const latest = await page.getByRole('button', { name: 'Latest' }).boundingBox(), box = await page.locator('.desk-compose, .run-dock .composer, .run-dock>*').first().boundingBox();
  expect(latest.y + latest.height).toBeLessThanOrEqual(box.y);
  await page.setViewportSize({ width: 1280, height: 260 });
  const [button, room] = await Promise.all([page.getByRole('button', { name: 'Latest' }), page.locator('.conversation-area')].map(item => item.boundingBox()));
  expect(room.height).toBeLessThan(48); expect(button.y).toBeGreaterThanOrEqual(room.y + room.height);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.screenshot({ path: test.info().outputPath('latest.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Latest' }).click();
  await expect.poll(gap).toBeLessThan(2);
  await stream(page, 1600);
  await expect(page.locator('.streaming-message')).toContainText('That is all.');
  await expect.poll(gap).toBeLessThan(2);
});
