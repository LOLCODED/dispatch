import { test, expect } from './fixtures.mjs';
import { exportRun } from './ui-helpers.mjs';

test('a usage-limited task asks before starting on another provider', { tag: '@run' }, async ({ page, request }) => {
  await request.post('/api/providers', { data: { id: 'claude', enabled: true } });
  try {
    await request.post('/api/models/refresh', { data: {} });
    const projects = await (await request.get('/api/projects')).json();
    const project = projects.find(item => item.name === 'Browser tool repository');
    const response = await request.post('/api/runs', { data: {
      projectId: project.id, input: 'Resume a task after a usage limit', execution: { provider: 'claude', model: 'opus' },
    } });
    expect(response.status(), await response.text()).toBe(201);
    const { id } = await response.json();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/runs/${id}`);
    const recovery = page.getByRole('region', { name: 'Provider usage limit' });
    await expect(recovery.getByRole('heading')).toHaveText('Claude Code reached its usage limit');
    await expect(recovery.getByRole('button', { name: 'Retry Claude Code' })).toBeVisible();
    await page.reload();
    await expect(recovery).toBeVisible();
    const stopped = await exportRun(request, id);
    expect(stopped.status).toBe('blocked');
    expect(stopped.supersededBy).toBeFalsy();
    expect(stopped.checks).toHaveLength(0);
    const queued = page.waitForResponse(res => res.url().endsWith('/usage-recovery') && res.status() === 201);
    await recovery.getByRole('button', { name: 'Continue with Codex', exact: true }).click();
    const { id: nextId } = await (await queued).json();
    await expect(page).toHaveURL(new RegExp(`/runs/${nextId}$`));
    await expect(page.locator('.run-state')).toContainText('Ready for review');
    const next = await exportRun(request, nextId);
    expect(next.provider).toBe('codex');
    expect(next.previousRunId).toBe(id);
    expect(next.workspace).toBe(stopped.workspace);
    expect(next.workerTurns[0].resumed).toBe(false);
    expect(next.checks.map(check => [check.status, check.revision])).toEqual([['passed', next.revision]]);
  } finally {
    await request.post('/api/providers', { data: { id: 'claude', enabled: false } });
  }
});
