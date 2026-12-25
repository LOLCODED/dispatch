import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hook = join(import.meta.dirname, '../.githooks/pre-push');

test('main and v2 only take files that passed CI here, and other branches are free', t => {
  const directory = mkdtempSync(join(tmpdir(), 'dispatch-gate-')), git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: directory, encoding: 'utf8' }).stdout.trim();
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  git('init', '-q'); writeFileSync(join(directory, 'a'), 'one'); git('add', '-A'); git('commit', '-qm', 'one');
  const sha = git('rev-parse', 'HEAD'), none = '0'.repeat(40);
  const push = (branch, pushed = sha) => spawnSync('sh', [hook], { cwd: directory, encoding: 'utf8', input: `refs/heads/x ${pushed} refs/heads/${branch} ${none}\n` });
  assert.equal(push('v2').status, 1);
  assert.match(push('main').stderr, /npm run ci/);
  assert.equal(push('some-work').status, 0);
  assert.equal(push('v2', none).status, 0);
  mkdirSync(join(directory, '.git/dispatch-ci')); writeFileSync(join(directory, '.git/dispatch-ci', git('rev-parse', 'HEAD^{tree}')), '');
  assert.equal(push('v2').status, 0);
});
