import test from 'node:test';
import assert from 'node:assert/strict';
import { afkAnswers, afkContinuation, afkLimit, recommended } from '../src/afk.mjs';

test('AFK answers take the recommended option, else the first, and never "Other"', () => {
  assert.equal(recommended([{ label: 'Keep it' }, { label: 'Port it (Recommended)' }]), 'Port it');
  assert.equal(recommended([{ label: 'Other' }, { label: 'Keep it' }]), 'Keep it');
  assert.equal(recommended([]), null);
  const { chosen, answers } = afkAnswers([{ id: 'q1', question: 'Which?', options: [{ label: 'A' }, { label: 'B (Recommended)' }] }, { id: 'q2', question: 'Name?' }]);
  assert.equal(chosen.q1, 'B'); assert.deepEqual(answers.q1, { answers: ['B'] });
  assert.match(chosen.q2, /best judgement/);
});

test('a blocked AFK run continues with its recommended option until the streak limit', () => {
  const question = "I'll retry the research.\n1. Continue with the research (Recommended)\n2. Retune from descriptions only";
  const next = afkContinuation({ status: 'blocked', question });
  assert.equal(next.afk, true); assert.match(next.input, /Go with: Continue with the research$/);
  assert.equal(afkContinuation({ status: 'blocked', question, afkStreak: afkLimit }), null, 'stops looping and waits for the operator');
  assert.equal(afkContinuation({ status: 'blocked', question: 'Log in to the CLI first.' }), null, 'no options means a real blocker');
  assert.equal(afkContinuation({ status: 'ready', question }), null);
  const left = { status: 'ready', remaining: { items: ['Add the sounds'], resolution: null } };
  assert.match(afkContinuation(left).input, /Finish the work you listed as left:\n- Add the sounds$/);
  assert.equal(afkContinuation({ ...left, afkStreak: 1 }), null, 'work left is picked up once');
  assert.equal(afkContinuation({ status: 'ready', yours: { items: ['Try it'] } }), null, 'what only the operator can do waits');
});

test('AFK runs every turn with full access without changing the saved access', async t => {
  const { liveFixture, settle } = await import('./live-double.mjs');
  const turns = [];
  const { live, engine, project } = await liveFixture(t, { behavior: async options => { turns.push(options.fullAccess === true); return { outcome: 'completed', sessionId: 'session-1', summary: 'Done.\nDISPATCH_COMMIT: chore: nothing' }; } });
  live.setAccess({ mode: 'home' }); live.setAfk(true);
  const run = await live.create({ projectId: project.id, input: 'Publish it' });
  await settle(engine, run);
  assert.deepEqual(turns, [true]); assert.equal(run.access, 'home'); assert.equal(live.accessMode, 'home');
  assert.ok(run.events.some(event => event.message === 'AFK is on, so this turn runs with full access.'));
  live.setAfk(false);
  assert.equal(live.turnAccess(run).fullAccess, false);
});

const chatFixture = async (t, behavior) => {
  const { liveFixture } = await import('./live-double.mjs');
  return liveFixture(t, { behavior });
};
const asked = [{ id: 'q1', question: 'Which sound?', options: [{ label: 'Whisper' }, { label: 'Growl (Recommended)' }] }];

test('one chat can be AFK while the others still ask, and its next turns stay AFK', async t => {
  const { settle } = await import('./live-double.mjs'), prompts = [];
  const { live, engine, project } = await chatFixture(t, async options => {
    prompts.push(options.prompt);
    const { answers } = await options.onQuestion(asked);
    return { outcome: 'completed', sessionId: 'session-1', summary: `Chose ${answers.q1.answers[0]}.\nDISPATCH_COMMIT: chore: nothing` };
  });
  const run = await live.create({ projectId: project.id, input: 'Add a sound', afk: true });
  await settle(engine, run);
  assert.equal(live.afk, false); assert.equal(live.isAway(run), true); assert.match(run.summary, /Chose Growl/); assert.match(prompts[0], /asked not to be asked/);
  const next = await live.followup(run.id, { input: 'Now the click' });
  assert.equal(next.afk, true); await settle(engine, next);
  await assert.rejects(live.create({ projectId: project.id, input: 'Another', afk: 'yes' }), /AFK is on or off/);
});

test('turning AFK on answers the question that is already open with the recommended option', async t => {
  const { settle } = await import('./live-double.mjs');
  const { live, engine, project } = await chatFixture(t, async options => {
    const { answers } = await options.onQuestion(asked);
    return { outcome: 'completed', sessionId: 'session-1', summary: `Chose ${answers.q1.answers[0]}.\nDISPATCH_COMMIT: chore: nothing` };
  });
  const run = await live.create({ projectId: project.id, input: 'Add a sound' });
  while (!live.interactions.pending.has(run.id)) await new Promise(resolve => setTimeout(resolve, 5));
  await live.setTurn(run.id, { afk: true }); await settle(engine, run);
  assert.match(run.summary, /Chose Growl/); assert.equal(run.interactions[0].status, 'answered');
});

test('AFK leaves an approval that protects something to the owner', async t => {
  const { live, engine, project } = await chatFixture(t, async () => ({ outcome: 'completed', sessionId: 's', summary: 'Done.\nDISPATCH_COMMIT: chore: nothing' }));
  const run = { id: 'r', interactions: [], artifacts: [], events: [], status: 'implementing', provider: 'codex' }, stop = new AbortController();
  const waiting = live.interactions.request(run, { kind: 'question', source: 'risk', questions: asked }, stop.signal).catch(() => {});
  live.interactions.answerAway(run);
  assert.equal(run.interactions[0].status, 'pending');
  stop.abort(); await waiting; assert.ok(engine && project);
});

test('access for the next turn is changed in the chat, and an unknown one is refused', async t => {
  const { settle } = await import('./live-double.mjs');
  const { live, engine, project } = await chatFixture(t, async () => ({ outcome: 'completed', sessionId: 's', summary: 'Done.\nDISPATCH_COMMIT: chore: nothing' }));
  engine.desktop = true;
  const run = await live.create({ projectId: project.id, input: 'Build it', access: 'home', localOnly: true });
  await settle(engine, run);
  await live.setTurn(run.id, { access: 'full' });
  assert.equal(run.access, 'home');
  const next = await live.followup(run.id, { input: 'Go on' });
  assert.equal(next.access, 'full'); await settle(engine, next);
  await assert.rejects(live.setTurn(next.id, { access: 'root' }), /Unsupported access/);
});
