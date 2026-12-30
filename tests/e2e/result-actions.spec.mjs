import { test, expect } from '@playwright/test';
import { alsoNarrowAndLight, desktopService, opened } from './desktop-service.mjs';

const link = { label: 'Open the preview', url: 'https://preview.example.test/12' };

function previews() {
  const plugin = { ran: 0, outcome: { state: 'running', memo: 'a1' } };
  plugin.connector = { id: 'previews', name: 'Previews', icon: 'M12 2 2 22h20z', actions: { preview: { label: 'Deploy previews', access: 'write', brief: 'Deploy a preview before you ask for a check by hand.',
    result: { label: 'Deploy a preview', run: () => { plugin.ran++; return { state: 'running', memo: 'a1' }; }, follow: () => plugin.outcome } } } };
  return plugin;
}

test('a plugin puts its own button on a finished change, and its result and link stay there', { tag: '@run' }, async ({ browser }, info) => {
  const plugin = previews(), service = await desktopService({ plugin: plugin.connector, report: 'The jump is higher.\n\nDISPATCH_YOURS:\n- Try the jump on a phone\n\nDISPATCH_COMMIT: feat: raise the jump' });
  service.live.resultActions.followMs = 50;
  try {
    const page = await opened(browser, service, `/chat/${service.run.id}`), result = page.getByRole('region', { name: 'Review result' }), button = result.getByRole('button', { name: /Deploy a preview/ });
    await expect(button).toBeEnabled(); await expect(page.getByRole('region', { name: 'Your turn' })).toContainText('Try the jump on a phone');
    await page.screenshot({ path: info.outputPath('offered.png') }); await alsoNarrowAndLight(page, info, 'offered');
    await button.click();
    await expect(button).toBeDisabled(); await expect(button).toHaveAttribute('aria-busy', 'true');
    await page.screenshot({ path: info.outputPath('running.png') });
    plugin.outcome = { state: 'failed', reason: 'The preview service is full. Remove an old preview first.' };
    await expect(result.getByRole('alert')).toContainText('The preview service is full.'); await expect(button).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('failed.png') });
    plugin.outcome = { state: 'done', title: 'Preview 12 is up', detail: 'Only people you invited can open it.', link };
    await result.getByRole('button', { name: 'Try again' }).click();
    await expect(result.getByText('Preview 12 is up')).toBeVisible(); expect(plugin.ran).toBe(2);
    await expect(result.getByRole('link', { name: link.label })).toHaveAttribute('href', link.url);
    await expect(result.getByRole('group', { name: 'Next step' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('done.png') }); await alsoNarrowAndLight(page, info, 'done');
  } finally { await service.close(); }
});
