import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { completes, liveFixture, settle, workerDouble } from './live-double.mjs';
import { usageHandover } from '../src/usage-recovery.mjs';

const limited = { outcome: 'failed', failureKind: 'usage_limit', retryAt: '2026-12-01T12:00:00.000Z', summary: 'Limit reached' };

test('a confirmed usage stop keeps partial work and waits for a single explicit provider choice', async t => {
  const claude = workerDouble(options => {
    writeFileSync(join(options.workspace, 'value.txt'), 'partially changed');
    return limited;
  });
  const codex = workerDouble(options => {
    assert.equal(readFileSync(join(options.workspace, 'value.txt'), 'utf8'), 'partially changed');
    assert.equal(options.sessionId, null);
    assert.match(options.prompt, /TICKET:\nUpdate the service[\s\S]*CURRENT DIFF SUMMARY:[\s\S]*value\.txt/);
    return completes(options);
  });
  const { live, engine, project } = await liveFixture(t, { adapter: codex, services: { adapters: { claude } } });
  live.providers.setEnabled('claude', true);
  await live.refreshModels();
  const run = await live.create({ projectId: project.id, input: 'Update the service', execution: { provider: 'claude', model: 'test-sol' } });
  await settle(engine, run);
  assert.equal(run.status, 'blocked');
  assert.deepEqual(run.usageLimit, { provider: 'claude', retryAt: limited.retryAt });
  assert.deepEqual(run.checks, []);
  assert.equal(run.blockedTree.files, 1);
  assert.equal(codex.calls.length, 0);
  assert.equal(claude.calls.length, 1);
  await assert.rejects(live.recoverUsage(run.id, { provider: 'cursor' }), /enabled provider/);

  const requests = await Promise.allSettled([live.recoverUsage(run.id, { provider: 'codex' }), live.recoverUsage(run.id, { provider: 'codex' })]);
  assert.equal(requests.filter(item => item.status === 'fulfilled').length, 1);
  const next = requests.find(item => item.status === 'fulfilled').value;
  await settle(engine, next);
  assert.equal(next.status, 'ready', JSON.stringify(next.events));
  assert.equal(next.workspace, run.workspace);
  assert.equal(next.branch, run.branch);
  assert.equal(next.previousRunId, run.id);
  assert.equal(next.provider, 'codex');
  assert.equal(codex.calls.length, 1);
  assert.deepEqual(next.checks.map(check => [check.status, check.revision]), [['passed', next.revision]]);
});

test('retry of an interrupted provider uses its exact native session, while a provider with no session can start fresh', async t => {
  const adapter = {
    ...workerDouble(completes),
    run: async options => {
      adapter.calls.push(options);
      if (adapter.calls.length === 1) return limited;
      if (adapter.calls.length === 2) { options.onSession('existing-session'); return limited; }
      return completes(options);
    },
  };
  const { live, engine, project } = await liveFixture(t, { adapter });
  const first = await live.create({ projectId: project.id, input: 'Change a value' });
  await settle(engine, first);
  assert.equal(first.sessionId, null);
  const second = await live.recoverUsage(first.id, { provider: 'codex' });
  await settle(engine, second);
  assert.match(adapter.calls[1].prompt, /TICKET:\nChange a value/);
  const third = await live.recoverUsage(second.id, { provider: 'codex' });
  await settle(engine, third);
  assert.equal(adapter.calls[2].sessionId, 'existing-session');
  assert.equal(third.status, 'ready');
});

test('a provider that cannot start leaves the task available for another explicit choice', async t => {
  const claude = workerDouble(() => limited);
  let available = false;
  const codex = { ...workerDouble(completes), capabilities: async () => ({ available, authenticated: available, detail: 'Provider login is unavailable.' }) };
  const { live, engine, project } = await liveFixture(t, { adapter: codex, services: { adapters: { claude } } });
  live.providers.setEnabled('claude', true);
  await live.refreshModels();
  const first = await live.create({ projectId: project.id, input: 'Confirm a value', execution: { provider: 'claude', model: 'test-sol' } });
  await settle(engine, first);
  const waiting = await live.recoverUsage(first.id, { provider: 'codex' });
  await settle(engine, waiting);
  assert.equal(waiting.status, 'blocked');
  assert.equal(waiting.usageRecoveryProblem, 'Provider login is unavailable.');
  assert.deepEqual(waiting.usageLimit, first.usageLimit);
  assert.equal(codex.calls.length, 0);
  available = true;
  const next = await live.recoverUsage(waiting.id, { provider: 'codex' });
  await settle(engine, next);
  assert.equal(next.status, 'ready');
  assert.equal(codex.calls[0].sessionId, null);
});

test('fresh context keeps recent written decisions in order within its budget', () => {
  const first = { id: 'first', interactions: [{ status: 'answered', questions: [{ id: 'q', question: 'Which service?' }], answers: { q: 'The local service.' } }] };
  const next = { previousRunId: first.id, input: 'Keep the existing API.' };
  assert.match(usageHandover(next, id => id === first.id ? first : null), /Operator reply: The local service\.[\s\S]*Operator follow-up: Keep the existing API\./);
  const large = { input: 'a'.repeat(5000), previousRunId: 'prior', interactions: Array.from({ length: 15 }, () => ({ status: 'answered', questions: [{ id: 'q', question: 'Question' }], answers: { q: 'b'.repeat(5000) } })) };
  assert.ok(usageHandover(large, () => next).length <= 6000);
});
