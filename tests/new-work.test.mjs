import assert from 'node:assert/strict';
import test from 'node:test';
import { newWorkBrief, newWorkFolder } from '../src/new-work.mjs';

const at = repositoryPath => ({ repositoryPath });
test('new work goes where most repositories are, or into the home folder', () => {
  assert.equal(newWorkFolder([at('/home/me'), at('/home/me/code/a'), at('/srv/b'), at('/home/me/code/c')], '/home/me'), '/home/me/code');
  assert.equal(newWorkFolder([at('/home/me')], '/home/me'), '/home/me'); assert.equal(newWorkFolder([], '/home/me'), '/home/me');
  assert.match(newWorkBrief([at('/srv/b')]), /folder of its own in \/srv with a Git repository/);
});
