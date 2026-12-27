import assert from 'node:assert/strict';
import test from 'node:test';
import { amountText, inStrip, jobCards, jobPlaces, leftText, orderJobs, shownJobs, stripLine, turnTasks } from '../web/lib/jobs.mjs';

const job = (name, fields) => ({ id: name, name, at: '1', state: 'running', ...fields });

test('one line says what matters most, however many jobs there are', () => {
  assert.deepEqual(stripLine([job('A', { progress: { done: 1, total: 2 } })]), { tone: 'live', title: 'A', detail: '1 of 2' });
  assert.deepEqual(stripLine([job('A'), job('B', { minutesLeft: 5 }), job('C', { state: 'waiting' })]), { tone: 'live', title: '2 running · 1 waiting', detail: 'Next to finish: B, about 5 min left' });
  assert.deepEqual(stripLine([job('A'), job('B', { state: 'failed' })]), { tone: 'bad', title: 'B failed', detail: '1 running' });
  assert.deepEqual(stripLine([job('A', { state: 'done' }), job('B', { state: 'done' })]), { tone: 'good', title: '2 jobs finished', detail: '' });
});

test('what was seen leaves the line, and what still runs never does', () => {
  assert.deepEqual([job('A', { seen: true }), job('B', { state: 'done' }), job('C', { state: 'done', seen: true }), job('D', { state: 'failed' }), job('E', { state: 'stopped' })].filter(inStrip).map(item => item.name), ['A', 'B', 'D']);
});

test('trouble comes first, then what ends next', () => {
  assert.deepEqual(orderJobs([job('done', { state: 'done' }), job('waits', { state: 'waiting' }), job('late', { minutesLeft: 90 }), job('soon', { minutesLeft: 2 }), job('bad', { state: 'lost' })]).map(item => item.name), ['bad', 'soon', 'late', 'waits', 'done']);
});

test('jobs of one purpose share a card, and so do those that began together', () => {
  const places = jobPlaces([job('A', { group: 'Copy' }), job('B'), job('C', { group: 'Copy', at: '5' }), job('D')]);
  assert.deepEqual(places.map(place => [place.at, place.jobs.length]), [['1', 2], ['1', 1], ['1', 1]]);
  assert.deepEqual(jobCards(places).map(card => [card.title, card.jobs.length]), [['Copy', 2], ['2 background jobs', 2]]);
  assert.equal(jobCards(jobPlaces([job('B')]))[0].title, 'B');
});

test('a list shows what still matters, and a search looks at all of it', () => {
  const jobs = [job('A', { device: 'Shed' }), job('B', { state: 'done', finishedAt: new Date().toISOString() }), job('C', { state: 'failed', seen: true })];
  assert.deepEqual(shownJobs(jobs).map(item => item.name), ['A']); assert.deepEqual(shownJobs(jobs, { filter: 'finished' }).map(item => item.name), ['B']);
  assert.deepEqual(shownJobs(jobs, { query: 'c' }).map(item => item.name), ['C']); assert.deepEqual(shownJobs(jobs, { query: 'shed' }).map(item => item.name), ['A']);
});

test('amounts and times are plain', () => {
  assert.deepEqual([leftText(5), leftText(60), leftText(100)], ['about 5 min left', 'about 1 hour left', 'about 1.5 hours left']);
  assert.equal(amountText(job('A', { state: 'failed', progress: { done: 40, total: 100, percent: true } })), 'Got to 40%');
  assert.deepEqual(turnTasks({ id: 'r', background: [{ id: 'x', state: 'completed' }] }), [{ id: 'x', state: 'done', runId: 'r', withTurn: true, seen: true }]);
});
