import assert from 'node:assert/strict';
import test from 'node:test';
import { modelName } from '../web/lib/providers.mjs';

test('a model reads by its short name, and the catalog has the last word', () => {
  assert.deepEqual(['claude-fable-5-2', 'claude-opus-5-20260101', 'fable', 'gpt-6-luna', undefined].map(model => modelName(model, 'claude')), ['Fable 5.2', 'Opus 5', 'Fable', 'gpt-6-luna', '']);
  assert.equal(modelName('gpt-6-luna', 'codex', [{ provider: 'codex', model: 'gpt-6-luna', displayName: 'GPT-6 Luna' }]), 'GPT-6 Luna');
});
