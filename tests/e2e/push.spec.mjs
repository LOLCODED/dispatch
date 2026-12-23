import { test, expect } from '@playwright/test';
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { Engine } from '../../src/engine.mjs';
import { LiveService } from '../../src/live.mjs';
import { createServer } from '../../src/server.mjs';
import { git } from '../../src/local-tools.mjs';
import { forgeDouble, pushesWithGit } from '../forge-double.mjs';
import { changeFacts, describeChange } from '../../src/change-summary.mjs';
import { tested } from './devices-state.mjs';
import { settle, temporaryRepository, unitCheck, workerDouble } from '../live-double.mjs';

const raw = /DISPATCH_|"scenario"|"scope"/;
const identity = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com'];
const summary = 'The jump now lands where the shadow shows. Both landing checks pass.';
const behavior = ({ workspace, prompt }) => {
  writeFileSync(join(workspace, 'value.txt'), 'changed');
  if (prompt.includes('sound')) writeFileSync(join(workspace, 'sound.txt'), 'thud');
  return { outcome: 'completed', sessionId: 'session-1', summary: `${summary}\nDISPATCH_COMMIT: feat: ${prompt.includes('sound') ? 'play a sound on landing' : 'land the jump on its shadow'}` };
};

// A desktop service of its own, with a real repository and a real remote it can push to.
async function desktopService({ suggests, report, push: allowed = true } = {}) {
  const { dir, repo } = await temporaryRepository('dispatch-push-e2e-'), origin = join(dir, 'origin.git'), forge = pushesWithGit(forgeDouble());
  if (suggests) forge.connector.suggests = suggests;
  await git(dir, ['clone', '--quiet', '--bare', repo, origin]); await git(repo, ['remote', 'add', 'origin', origin]);
  const engine = new Engine({ dataDir: join(dir, 'data'), desktop: true }), live = new LiveService(engine, { adapter: workerDouble(report ? options => ({ ...behavior(options), summary: report }) : behavior), connectors: [forge.connector] });
  const project = await live.saveProject({ name: 'moon-hopper', repositoryPath: repo, baseBranch: 'main', confirmed: true, validation: [unitCheck], connectors: { forge: { enabled: true, actions: { push: allowed }, settings: {} } } });
  const run = await live.create({ projectId: project.id, input: 'Land the jump on its shadow' }); await settle(engine, run); expect(run.status).toBe('ready');
  engine.store.state.setupCompletedAt = new Date().toISOString();
  const server = createServer(engine, { desktop: { resources: dir, token: 'push' } }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const close = async () => { await service.context?.close(); server.closeAllConnections(); server.close(); await engine.shutdown(); rmSync(dir, { recursive: true, force: true }); };
  const service = { engine, live, project, repo, origin, run, close, url: `http://127.0.0.1:${server.address().port}`, subjects: async () => (await git(origin, ['log', '--format=%s', 'main'])).split('\n') };
  return service;
}
const alsoNarrowAndLight = async (page, info, name) => {
  await page.emulateMedia({ colorScheme: 'light' }); await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`${name}-narrow-light.png`) });
  await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width: 1280, height: 860 });
};
const opened = async (browser, service, path) => {
  const context = service.context = await browser.newContext({ httpCredentials: { username: 'desktop', password: 'push' }, viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }), page = await context.newPage();
  await page.goto(service.url + path); return page;
};

test('a repository set to push straight to its branch pushes on one click and the chat goes on', { tag: '@run' }, async ({ browser }, info) => {
  const service = await desktopService({ suggests: { delivery: 'push' } });
  try {
    const page = await opened(browser, service, `/chat/${service.run.id}`), next = page.getByRole('group', { name: 'Next step' });
    await expect(next.getByRole('button', { name: 'Push to main', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('push-first.png') });
    await next.getByRole('button', { name: 'Other ways to deliver' }).click();
    await expect(page.getByRole('menuitem', { name: 'Open draft pull request' })).toBeVisible();
    await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath('push-menu.png') });
    await page.keyboard.press('Escape');
    expect(await service.subjects()).toEqual(['Initial']);
    writeFileSync(join(service.repo, 'value.txt'), 'my own edit');
    await next.getByRole('button', { name: 'Push to main', exact: true }).click();
    const result = page.getByRole('region', { name: 'Review result' });
    await expect(result.getByText('Pushed to main')).toBeVisible(); await expect(result.locator('a[href^="https://forge.example/repo/commit/"]')).toBeVisible();
    await expect(page.getByText('Your checkout of moon-hopper was left as it is: it has uncommitted changes to value.txt.')).toBeVisible();
    await expect(next).toHaveCount(0); await expect(page.getByRole('main')).toContainText('Completed'); await expect(page.locator('.chat-list').getByRole('link', { name: 'land the jump on its shadow' })).toBeVisible();
    expect(await service.subjects()).toEqual(['feat: land the jump on its shadow', 'Initial']); expect(readFileSync(join(service.repo, 'value.txt'), 'utf8')).toBe('my own edit');
    await page.screenshot({ path: info.outputPath('push-done.png') }); await alsoNarrowAndLight(page, info, 'push-done');
    const reply = page.getByRole('textbox').last(); await reply.fill('Play a sound on landing too'); await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(next.getByRole('button', { name: 'Push to main', exact: true })).toBeVisible(); await next.getByRole('button', { name: 'Push to main', exact: true }).click();
    await expect.poll(service.subjects).toHaveLength(3);
  } finally { await service.close(); }
});

test('a pushed chat keeps its test results as lists, and nothing it printed reaches Git, the pull request or the other device', { tag: '@run' }, async ({ browser }, info) => {
  const printed = `${summary}\n\n${tested.map(item => `DISPATCH_PROOF: ${JSON.stringify(item)}`).join('\n')}\n\nDISPATCH_REMAINING:\n- Try the jump on a phone\n\nThat is all. DISPATCH_COMMIT: feat: land the jump on its shadow`;
  const service = await desktopService({ suggests: { delivery: 'push' }, report: printed });
  try {
    const page = await opened(browser, service, `/chat/${service.run.id}`), main = page.getByRole('main');
    await expect(main.locator('.summary-actions').getByRole('button')).toHaveText(['Do them now', 'Save for later', 'Skip them']);
    const { title, body } = describeChange(changeFacts(service.run)); expect(title + body).not.toMatch(raw); expect(body).toContain('- The jump now lands');
    await page.getByRole('button', { name: 'Push to main', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Review result' }).getByText('Pushed to main')).toBeVisible();
    await expect(main.getByRole('region', { name: 'What was tested' })).toHaveCount(1); await expect(main.getByRole('region', { name: 'What was tested' }).getByRole('listitem')).toHaveCount(4);
    await expect(main.getByRole('region', { name: 'Still to check' })).toContainText('Try the jump on a phone');
    await expect(main).not.toContainText(raw); await expect(main).not.toContainText('What should happen to them?');
    expect(await git(service.origin, ['log', '--format=%B', 'main'])).not.toMatch(raw); expect(await service.subjects()).toEqual(['feat: land the jump on its shadow', 'Initial']);
    await page.emulateMedia({ colorScheme: 'light' }); await page.setViewportSize({ width: 1440, height: 1000 }); await main.getByRole('region', { name: 'Still to check' }).scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    await page.screenshot({ path: process.env.QUIRK_SHOTS ? `${process.env.QUIRK_SHOTS}/pushed-with-tests.png` : info.outputPath('pushed-with-tests.png') });
  } finally { await service.close(); }
});

test('a refused push says why, and the pull request is still there', { tag: '@run' }, async ({ browser }, info) => {
  const service = await desktopService(), hook = join(service.origin, 'hooks', 'pre-receive');
  try {
    writeFileSync(hook, '#!/bin/sh\necho "main is protected, use a pull request" >&2\nexit 1\n'); chmodSync(hook, 0o755);
    const page = await opened(browser, service, `/chat/${service.run.id}`), next = page.getByRole('group', { name: 'Next step' });
    await expect(next.getByRole('button', { name: 'Open draft pull request' })).toBeVisible();
    await next.getByRole('button', { name: 'Other ways to deliver' }).click(); await page.getByRole('menuitem', { name: 'Push to main' }).click();
    await expect(page.getByRole('alert')).toContainText('main was not pushed: main is protected, use a pull request.');
    await expect(next.getByRole('button', { name: 'Open draft pull request' })).toBeVisible();
    expect(await service.subjects()).toEqual(['Initial']); expect(service.live.projects[0].whenReady).toBe('suggested');
    await page.screenshot({ path: info.outputPath('push-refused.png') });
  } finally { await service.close(); }
});

test('a push switch that is off stops the click and leads to the switch', { tag: '@run' }, async ({ browser }, info) => {
  const service = await desktopService({ suggests: { delivery: 'push' }, push: false });
  try {
    const page = await opened(browser, service, `/chat/${service.run.id}`), next = page.getByRole('group', { name: 'Next step' });
    await next.getByRole('button', { name: 'Push to main', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Pushing is turned off for Example Forge'); expect(service.engine.runs).toHaveLength(1);
    await page.screenshot({ path: info.outputPath('push-switch-off.png') }); await alsoNarrowAndLight(page, info, 'push-switch-off');
    await page.getByRole('button', { name: 'Show the switch' }).click();
    const toggle = page.getByRole('switch', { name: 'Push task branches' });
    await expect(toggle).toBeInViewport(); await expect(toggle).toBeFocused(); await toggle.click();
    await page.getByRole('button', { name: 'Save repository' }).click(); await expect.poll(() => service.live.projects[0].connectors.forge.actions.push).toBe(true);
    await page.goto(`${service.url}/chat/${service.run.id}`);
    await next.getByRole('button', { name: 'Push to main', exact: true }).click(); await expect.poll(service.subjects).toHaveLength(2);
  } finally { await service.close(); }
});

test('the repository settings show the suggested delivery and keep the owner’s choice', { tag: '@setup' }, async ({ browser }, info) => {
  const service = await desktopService({ suggests: { delivery: 'push' } });
  try {
    const page = await opened(browser, service, `/admin/projects/${service.project.id}#extras`), choice = page.getByRole('combobox', { name: 'When work is ready' });
    await expect(choice).toContainText('Push to main'); await expect(page.getByText(/Suggested by Example Forge/)).toBeVisible();
    await page.screenshot({ path: info.outputPath('push-setting.png') });
    await choice.click(); await page.getByRole('option', { name: 'Pull request' }).click();
    await page.getByRole('button', { name: 'Save repository' }).click();
    await expect.poll(() => service.live.projects[0].whenReady).toBe('pull-request');
    await expect(page.getByText(/Suggested by Example Forge/)).toHaveCount(0);
    await page.goto(`${service.url}/chat/${service.run.id}`);
    await expect(page.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Open draft pull request' })).toBeVisible();
  } finally { await service.close(); }
});
