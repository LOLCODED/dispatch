import assert from 'node:assert/strict';
import test from 'node:test';
import { answerAsk, askOf } from '../src/asking.mjs';
import { Needs } from '../src/needs.mjs';
import { computers } from './device-double.mjs';
import { liveFixture, settle, until, workerDouble } from './live-double.mjs';

const slow = { timeout: 60_000 }, pending = more => ({ status: 'implementing', interactions: [{ id: 'r1', status: 'pending', createdAt: '2026-01-02T00:00:00.000Z', questions: [{ id: 'team', question: 'Which team signs it?', options: [{ label: 'Mine (Recommended)', description: 'Free' }, { label: 'Work' }] }], ...more }] });
const blocked = (question, more) => ({ status: 'blocked', question, finishedAt: '2026-01-02T00:00:00.000Z', ...more });

test('a plain question can be answered elsewhere, and what needs its chat is only pointed to', () => {
  const ask = askOf(pending()); assert.deepEqual([ask.id, ask.text, ask.questions[0].options.map(({ label }) => label)], ['r1', 'Which team signs it?', ['Mine (Recommended)', 'Work']]);
  for (const more of [{ command: { reason: 'Install it' } }, { steer: { reason: 'Tell it' } }, { setup: { reason: 'Sign in' } }, { approval: {} }, { review: {} }, { source: 'risk' }, { questions: [{ id: 'a', question: 'Which look?', options: [{ label: 'A', showId: 'x' }] }] }]) assert.equal(askOf(pending(more)).questions, undefined, JSON.stringify(more));
  assert.equal(askOf(pending({ command: { reason: 'Install it' } })).text, 'Install it'); assert.equal(askOf({ status: 'implementing', interactions: [] }), null); assert.equal(askOf(blocked('Which?', { usageLimit: {} })), null);
  assert.equal(askOf(blocked('Approve this plan', { plan: true })).questions, undefined); assert.deepEqual(askOf(blocked('Which one?\n1. Red\n2. Blue')).questions[0].options.map(({ label }) => label), ['Red', 'Blue']);
  assert.equal(askOf(pending({ questions: [{ id: 'a', question: 'Use it?', options: [{ label: 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB' }] }] })).questions, undefined, 'an answer that holds a secret is not sent to another device');
});

test('a chat that ended with a question goes on with the answer, and only once', async t => {
  const outcomes = [{ outcome: 'blocked', sessionId: 's', summary: 'Which one?\n1. Red\n2. Blue' }], adapter = workerDouble(async () => outcomes.shift() ?? { outcome: 'completed', sessionId: 's', summary: 'Done' }), { live, engine } = await liveFixture(t, { desktop: true, adapter });
  const needs = new Needs({ live, director: { workflows: [], latest: () => ({}) } }), run = await live.create({ input: 'Paint it', kind: 'answer' }, { director: true }); await settle(engine, run);
  const [item] = needs.asking(); assert.equal(item.run, run.id); await assert.rejects(answerAsk(live, run.id, { answer: ' ' }), /Write an answer/); await assert.rejects(needs.act({ key: 'ask:x', action: 'answer', answers: {} }), /already answered/);
  const { run: next } = await needs.act({ key: item.key, action: 'answer', answers: { answer: 'Blue' } }); await settle(engine, engine.get(next)); assert.match(adapter.calls.at(-1).prompt, /Blue/); assert.deepEqual(needs.asking(), []);
});

test('a question on the Mac is answered from the PC, and the agent there hears it', slow, async t => {
  const { PC, Mac, connect } = await computers(t, ['PC', 'Mac']); await connect('PC', 'Mac'); const run = await Mac.live.create({ input: 'hold and think', kind: 'answer' }, { director: true }); await until(() => run.startedAt && run.status !== 'queued');
  const heard = Mac.live.interactions.request(run, { kind: 'question', questions: [{ id: 'team', question: 'Which team?', options: [{ label: 'Mine' }, { label: 'Work' }] }] }, new AbortController().signal);
  const find = async () => (await PC.devices()).servers[0]?.needs?.asking?.[0]; await PC.until(find, 'the question arrives'); const { key, profile, title } = await find(), origin = (await PC.devices()).servers[0].origin; assert.ok(title);
  const body = { id: '99999999-9999-4999-8999-999999999991', action: 'answer', items: [{ key, profile, origin, answers: { team: 'Mine' } }] }, replies = await Promise.all([PC.call('/api/needs', body), PC.call('/api/needs', body)]);
  assert.deepEqual(replies.map(({ body: { results } }) => results[0].problem), [undefined, undefined]); assert.equal((await heard).answers.team.answers[0], 'Mine'); await PC.until(async () => !await find(), 'the question goes'); Mac.network.release = true; await settle(Mac.engine, run);
});
