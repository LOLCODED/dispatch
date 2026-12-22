import { test, expect } from './fixtures.mjs';
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from '../../src/server.mjs';
import { liveFixture, temporaryRepository, unitCheck, until, waitsForAbort } from '../live-double.mjs';

test('Chat connects to native worktree PTYs during simultaneous agent turns', { tag: '@ui' }, async ({ page }, info) => {
  const helper = resolve('dist/Dispatch.app/Contents/Resources/dispatch-terminal');
  test.skip(!existsSync(helper), 'Build the native helper with desktop:build first.');
  const cleanup = [];
  const t = { after: fn => cleanup.push(fn) };
  try {
    const { live, engine, adapter, project, dir } = await liveFixture(t, {
      desktop: true, concurrency: 2, project: { name: 'Service' }, behavior: waitsForAbort,
    });
    const other = await temporaryRepository();
    cleanup.push(() => rmSync(other.dir, { recursive: true, force: true }));
    const linked = await live.saveProject({ repositoryPath: other.repo, name: 'Client', baseBranch: 'main', confirmed: true, validation: [unitCheck] });
    const single = await live.create({ input: 'Check the service', projectId: project.id });
    const both = await live.create({ input: 'Update both reports', projectIds: [project.id, linked.id] });
    await until(() => adapter.calls.length === 2);
    // Keep login scripts and the developer environment out of the test PTYs.
    symlinkSync(helper, join(dir, 'pty'));
    writeFileSync(join(dir, 'dispatch-terminal'), '#!/bin/sh\nexec env -i PATH=/usr/bin:/bin PS1="% " "$(dirname "$0")/pty" "$1" "$2" /bin/sh -if\n', { mode: 0o700 });
    const token = randomUUID(), server = createServer(engine, { desktop: { resources: dir, token } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => {
      server.stopDesktop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.setExtraHTTPHeaders({ Authorization: 'Basic ' + Buffer.from('desktop:' + token).toString('base64') });
    const terminal = page.getByRole('button', { name: 'Terminal', exact: true });
    const screens = page.getByRole('application', { name: 'shell terminal' });
    async function verify(screen, marker) {
      await screen.click();
      await page.keyboard.type('test -t 0 && cat marker');
      await page.keyboard.press('Enter');
      await expect(screen).toContainText(marker);
    }
    for (const [item, name] of [[single, 'First service'], [both, 'Second service'], [both.linked[0], 'Client ready']])
      writeFileSync(join(item.workspace, 'marker'), name + '\n');
    await page.goto(base + '/chat/' + single.id);
    await terminal.click();
    await verify(screens.first(), 'First service');
    await page.goto(base + '/chat/' + both.id);
    await terminal.click();
    await page.getByText('Open 2 shells').click();
    await verify(screens.first(), 'Second service');
    await verify(screens.last(), 'Client ready');
    await expect(screens.first()).not.toContainText('Client ready');
    const divider = page.getByRole('separator', { name: 'Pane size' });
    const bounds = await divider.boundingBox();
    await divider.hover();
    await page.mouse.down();
    await page.mouse.move(bounds.x + 60, bounds.y + 50, { steps: 6 });
    await page.mouse.up();
    await expect(divider).not.toHaveAttribute('aria-valuenow', '50');
    await terminal.click();
    await expect(screens).toHaveCount(0);
    await terminal.click();
    await expect(screens.first()).toContainText('Second service');
    await expect(screens.last()).toContainText('Client ready');
    await expect(page.getByText('Reconnecting…')).toHaveCount(0);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('native-shells.png') });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.screenshot({ animations: 'disabled', path: info.outputPath('native-dark.png') });
    await page.setViewportSize({ width: 390, height: 820 });
    await expect(terminal).toHaveAttribute('aria-pressed', 'false');
    await terminal.click();
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
    await expect(screens.last()).toBeInViewport();
    await page.screenshot({ animations: 'disabled', path: info.outputPath('native-narrow.png') });
    expect(engine.active.size).toBe(2);
    expect(adapter.calls).toHaveLength(2);
    await page.goto('about:blank');
  } finally {
    for (const dispose of cleanup.reverse()) await dispose();
  }
});
