import { test, expect } from '@playwright/test';
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { Engine } from '../../src/engine.mjs';
import { LiveService } from '../../src/live.mjs';
import { createServer } from '../../src/server.mjs';
import { git } from '../../src/local-tools.mjs';
import { forgeDouble } from '../forge-double.mjs';
import { settle, temporaryRepository, unitCheck, workerDouble } from '../live-double.mjs';

const identity = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com'];
const summary = 'The jump now lands where the shadow shows. Both landing checks pass.';
const behavior = ({ workspace, prompt }) => {
  writeFileSync(join(workspace, 'value.txt'), 'changed');
  if (prompt.includes('sound')) writeFileSync(join(workspace, 'sound.txt'), 'thud');
  return { outcome: 'completed', sessionId: 'session-1', summary: `${summary}\nDISPATCH_COMMIT: feat: ${prompt.includes('sound') ? 'play a sound on landing' : 'land the jump on its shadow'}` };
};

// A desktop service of its own, with a real repository and a real remote it can push to.
async function desktopService({ suggests } = {}) {
  const { dir, repo } = await temporaryRepository('dispatch-push-e2e-'), origin = join(dir, 'origin.git'), forge = forgeDouble();
  if (suggests) forge.connector.suggests = suggests;
  await git(dir, ['clone', '--quiet', '--bare', repo, origin]); await git(repo, ['remote', 'add', 'origin', origin]);
  const engine = new Engine({ dataDir: join(dir, 'data'), desktop: true }), live = new LiveService(engine, { adapter: workerDouble(behavior), connectors: [forge.connector] });
  const project = await live.saveProject({ name: 'moon-hopper', repositoryPath: repo, baseBranch: 'main', confirmed: true, validation: [unitCheck], connectors: { forge: { enabled: true, actions: {}, settings: {} } } });
  const run = await live.create({ projectId: project.id, input: 'Land the jump on its shadow' }); await settle(engine, run); expect(run.status).toBe('ready');
  engine.store.state.setupCompletedAt = new Date().toISOString();
  const server = createServer(engine, { desktop: { resources: dir, token: 'push' } }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const close = async () => { await service.context?.close(); server.closeAllConnections(); server.close(); await engine.shutdown(); rmSync(dir, { recursive: true, force: true }); };
  const service = { engine, live, project, repo, origin, run, close, url: `http://127.0.0.1:${server.address().port}`, subjects: async () => (await git(origin, ['log', '--format=%s', 'main'])).split('\n') };
  return service;
}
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
    await expect(page.getByText(/Pushed to main at/)).toBeVisible();
    await expect(page.getByText(/main has uncommitted changes to value\.txt/)).toBeVisible();
    await expect(next).toHaveCount(0); await expect(page.getByRole('main')).toContainText('Completed'); await expect(page.locator('.chat-list').getByRole('link', { name: 'land the jump on its shadow' })).toBeVisible();
    expect(await service.subjects()).toEqual(['feat: land the jump on its shadow', 'Initial']); expect(readFileSync(join(service.repo, 'value.txt'), 'utf8')).toBe('my own edit');
    await page.screenshot({ path: info.outputPath('push-done.png') });
    const reply = page.getByRole('textbox').last(); await reply.fill('Play a sound on landing too'); await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(next.getByRole('button', { name: 'Push to main', exact: true })).toBeVisible(); await next.getByRole('button', { name: 'Push to main', exact: true }).click();
    await expect.poll(service.subjects).toHaveLength(3);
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
