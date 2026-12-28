import assert from 'node:assert/strict';
import test from 'node:test';
import { LostSetup } from '../src/devices/lost-setup.mjs';
import { SetupOffers } from '../src/devices/setup-offer.mjs';
import { Needs } from '../src/needs.mjs';

const { signal } = new AbortController(), store = () => ({ state: { board: { items: {} }, runs: [], needsSeen: [] }, saved: 0, save() { this.saved++; } });
const codex = ready => [{ id: 'codex', name: 'Codex', ready }];

test('what worked and stopped is noticed on the second look, and forgotten once it works or is turned off', () => {
  const kept = store(), lost = new LostSetup(kept);
  lost.note('agent', codex(false)); lost.note('agent', codex(false)); assert.deepEqual(lost.list(), [], 'what never worked is not missing');
  lost.note('agent', codex(true)); assert.equal(lost.waits('agent'), false); lost.note('agent', codex(false)); assert.deepEqual(lost.list(), []); assert.ok(lost.waits('agent')); lost.note('agent', codex(false));
  const [{ kind, what, name, at }] = lost.list(); assert.deepEqual([kind, what, name], ['agent', 'codex', 'Codex']); assert.ok(at);
  assert.equal(new LostSetup(kept).list().length, 1, 'a restart keeps it'); lost.note('connection', []); assert.equal(lost.list().length, 1);
  const { saved } = kept; lost.note('agent', codex(false)); assert.equal(kept.saved, saved, 'nothing new is not saved again');
  lost.note('agent', codex(true)); assert.deepEqual(lost.list(), []);
  lost.note('agent', codex(false)); lost.note('agent', codex(false)); lost.note('agent', []); assert.deepEqual(lost.list(), []);
});

test('one that was put away stays away until it breaks again', async () => {
  const kept = store(), lost = new LostSetup(kept), needs = new Needs({ live: { engine: { store: kept, runs: [] }, jobs: { items: [] } }, director: { workflows: [], latest: () => ({}) }, lost });
  needs.broken = () => []; lost.note('connection', [{ id: 'github', name: 'GitHub', ready: true }]); const off = () => lost.note('connection', [{ id: 'github', name: 'GitHub', ready: false }]); off(); off();
  const [{ key }] = needs.missing(); await assert.rejects(needs.act({ key, action: 'fix' }), /Open this/); await needs.act({ key, action: 'seen' }); assert.deepEqual(needs.missing(), []);
});

function offers({ answer = 'It works now', access = ['read', 'manage'], online = true, after = 1, away = false } = {}) {
  let looks = 0; const asked = [], mac = { name: 'Mac', origin: 'https://mac.example.test', online, access, connections: [{ id: 'github', name: 'GitHub', on: true, state: 'ready' }] };
  const servers = { overview: () => [{ ...mac, providers: codex(looks++ > after) }] }, details = { providers: codex(true), connections: [], refreshProviders: async () => {}, refreshConnections: async () => {} };
  const live = { isAway: () => away, interactions: { request: async (_, details) => { asked.push(details); return { answers: { setup: { answers: [answer] } } }; } } };
  return { asked, use: args => new SetupOffers({ live, devices: { device: { name: 'PC' }, servers, sync: { details } }, waitMs: 1 }).call({}, { reason: 'The review needs it.', ...args }, signal) };
}

test('a chat offers a setup on another device, and hears when it really works there', async () => {
  const { asked, use } = offers({ after: 4 }); assert.deepEqual(await use({ device: 'mac', what: 'codex' }), { ready: true });
  assert.deepEqual(asked[0].setup, { kind: 'agent', id: 'codex', name: 'Codex', reason: 'The review needs it.', device: 'Mac', origin: 'https://mac.example.test' }); assert.match(asked[0].questions[0].question, /Set up Codex on Mac\?/);
  assert.match((await offers({ after: 99 }).use({ device: 'Mac', what: 'Codex' })).note, /does not report it yet/);
});

test('what already works is not asked, and a no or other words reach the agent', async () => {
  for (const args of [{ device: 'Mac', what: 'GitHub' }, { what: 'Codex' }, { device: 'PC', what: 'codex' }]) { const { asked, use } = offers(); assert.equal((await use(args)).ready, true); assert.equal(asked.length, 0); }
  assert.match((await offers({ answer: 'Not now', after: 99 }).use({ device: 'Mac', what: 'codex' })).note, /not want/);
  assert.equal((await offers({ answer: 'Use Claude instead', after: 99 }).use({ device: 'Mac', what: 'codex' })).operator, 'Use Claude instead');
});

test('a setup that cannot work is refused with what to do', async () => {
  const args = { device: 'Mac', what: 'codex' };
  await assert.rejects(offers({ access: ['read'] }).use(args), /does not let this device manage it/); await assert.rejects(offers({ online: false }).use(args), /cannot be reached/); await assert.rejects(offers({ away: true }).use(args), /away/);
  await assert.rejects(offers().use({ device: 'Fridge', what: 'codex' }), /as look shows it/); await assert.rejects(offers().use({ device: 'Mac', what: 'Xcode' }), /set up with commands/); await assert.rejects(offers({ after: 99 }).use({ ...args, reason: ' ' }), /one sentence/);
});
