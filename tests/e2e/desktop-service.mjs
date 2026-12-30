import { expect } from '@playwright/test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { Engine } from '../../src/engine.mjs';
import { LiveService } from '../../src/live.mjs';
import { createServer } from '../../src/server.mjs';
import { git } from '../../src/local-tools.mjs';
import { forgeDouble, pushesWithGit } from '../forge-double.mjs';
import { settle, temporaryRepository, unitCheck, workerDouble } from '../live-double.mjs';

export const summary = 'The jump now lands where the shadow shows. Both landing checks pass.';
export const behavior = ({ workspace, prompt }) => {
  writeFileSync(join(workspace, 'value.txt'), 'changed');
  if (prompt.includes('sound')) writeFileSync(join(workspace, 'sound.txt'), 'thud');
  return { outcome: 'completed', sessionId: 'session-1', summary: `${summary}\nDISPATCH_COMMIT: feat: ${prompt.includes('sound') ? 'play a sound on landing' : 'land the jump on its shadow'}` };
};

// A desktop service of its own, with a real repository and a real remote it can push to.
export async function desktopService({ suggests, report, push: allowed = true, plugin } = {}) {
  const { dir, repo } = await temporaryRepository('dispatch-push-e2e-'), origin = join(dir, 'origin.git'), forge = pushesWithGit(forgeDouble());
  if (suggests) forge.connector.suggests = suggests;
  await git(dir, ['clone', '--quiet', '--bare', repo, origin]); await git(repo, ['remote', 'add', 'origin', origin]);
  const engine = new Engine({ dataDir: join(dir, 'data'), desktop: true }), live = new LiveService(engine, { adapter: workerDouble(report ? options => ({ ...behavior(options), summary: report }) : behavior), connectors: [forge.connector, ...(plugin ? [plugin] : [])] });
  const project = await live.saveProject({ name: 'moon-hopper', repositoryPath: repo, baseBranch: 'main', confirmed: true, validation: [unitCheck], connectors: { forge: { enabled: true, actions: { push: allowed }, settings: {} }, ...(plugin && { [plugin.id]: { enabled: true, actions: Object.fromEntries(Object.keys(plugin.actions).map(id => [id, true])), settings: {} } }) } });
  const run = await live.create({ projectId: project.id, input: 'Land the jump on its shadow' }); await settle(engine, run); expect(run.status).toBe('ready');
  engine.store.state.setupCompletedAt = new Date().toISOString();
  const server = createServer(engine, { desktop: { resources: dir, token: 'push' } }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const close = async () => { await service.context?.close(); server.closeAllConnections(); server.close(); await engine.shutdown(); rmSync(dir, { recursive: true, force: true }); };
  const service = { engine, live, project, repo, origin, run, close, url: `http://127.0.0.1:${server.address().port}`, subjects: async () => (await git(origin, ['log', '--format=%s', 'main'])).split('\n') };
  return service;
}
export const alsoNarrowAndLight = async (page, info, name) => {
  await page.emulateMedia({ colorScheme: 'light' }); await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`${name}-narrow-light.png`) });
  await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width: 1280, height: 860 });
};
export const opened = async (browser, service, path) => {
  const context = service.context = await browser.newContext({ httpCredentials: { username: 'desktop', password: 'push' }, viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }), page = await context.newPage();
  await page.goto(service.url + path); return page;
};
