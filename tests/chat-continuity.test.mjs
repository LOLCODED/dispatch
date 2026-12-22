import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveFixture, settle, workerDouble } from './live-double.mjs';

for (const sandbox of [true, false]) test(sandbox
  ? 'switching provider during discovery carries the diagnosis into an isolated edit'
  : 'a pending switch cannot bypass worktree access after a read-only investigation', async t => {
  const editor = workerDouble(({ workspace }) => {
    writeFileSync(join(workspace, 'value.txt'), 'changed');
    return { outcome: 'completed', sessionId: 'edit', summary: 'Updated the parser' };
  });
  editor.contract = { sandbox };
  editor.models = async () => ({ available: true, models: [{ model: 'compact', supportedReasoningEfforts: [] }] });
  const { live, project, adapter, engine } = await liveFixture(t, {
    desktop: true, services: { adapters: { claude: editor } },
    behavior: async (options, turn) => {
      assert.ok(options.readOnly);
      if (turn === 1) return { outcome: 'completed', sessionId: 'answer', summary: 'The parser drops a leading zero.' };
      assert.equal(options.sessionId, 'answer');
      assert.equal((await options.tools.call('dispatch_worktrees', { paths: [project.repositoryPath] })).isError, false);
      live.switchModel(engine.runs[0].id, { provider: 'claude', model: 'compact' });
      return { outcome: 'completed', sessionId: 'answer', summary: 'Located the parser in the import step.' };
    },
  });
  adapter.contract = { discovery: true, sessions: true };
  live.providers.setEnabled('claude', true);
  await live.refreshModels();
  const first = await live.create({ input: 'Why is the identifier truncated?', kind: 'answer', access: 'worktrees' },
    { director: true, conversational: true });
  await settle(engine, first);
  const next = await live.followup(first.id, { input: 'Fix it' });
  await settle(engine, next);
  if (!sandbox) {
    assert.equal(next.status, 'blocked');
    assert.match(next.events.at(-1).message, /no sandbox/);
    assert.equal(editor.calls.length, 0);
    return;
  }
  assert.equal(next.status, 'ready', next.events.at(-1).message);
  assert.equal(next.kind, 'change');
  assert.equal(next.access, 'worktrees');
  assert.equal(next.localOnly, true);
  assert.equal(adapter.calls.length, 2);
  assert.equal(editor.calls.length, 1);
  const [edit] = editor.calls;
  assert.equal(edit.sessionId, null);
  assert.equal(edit.workspace, next.workspace);
  assert.notEqual(edit.workspace, project.repositoryPath);
  assert.equal(readFileSync(join(project.repositoryPath, 'value.txt'), 'utf8'), 'original');
  assert.match(edit.prompt, /Prior conversation excerpts[\s\S]*leading zero[\s\S]*import step[\s\S]*LATEST FOLLOW-UP:\nFix it/);
});
