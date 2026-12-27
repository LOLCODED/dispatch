import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chatSections } from '../src/chat-projects.mjs';
import { claudeArgs } from '../src/claude.mjs';
import { Director } from '../src/director.mjs';
import { toolSet } from '../src/dispatch-tools.mjs';
import { nextRun, timing, workflowKey, workflowState } from '../src/workflow-definition.mjs';
import { noteAllStarts, noteStarts, policies } from '../src/workflow-policy.mjs';
import { lastDue, nextDue, scheduleText } from '../src/workflow-schedule.mjs';
import { workflowTool } from '../src/workflow-tool.mjs';
import { attentionOf } from '../web/lib/attention.mjs';
import { changeKind, kindOf, monthDaysFrom, repeatKinds, scheduleOf } from '../web/lib/schedule-form.mjs';
import { liveFixture, settle, until } from './live-double.mjs';

const at = (month, day, hour = 0, minute = 0) => new Date(2027, month - 1, day, hour, minute), halfMinute = 30_000;
const base = { source: 'check', workspaceId: 'all', id: 'abc', prompt: 'Look at the builds', success: 'Say what broke', mode: 'observe', trigger: 'schedule', times: ['09:00'], notify: 'attention' };

async function setup(t, { behavior = () => ({ outcome: 'completed', sessionId: 's', summary: '**All fine.**\nMore.' }), ...options } = {}) {
  const fixture = await liveFixture(t, { desktop: true, behavior, ...options }), { engine, live } = fixture, director = new Director(engine), state = engine.store.state;
  const use = (list, now, previous = state.workflows ?? []) => { state.workflows = list; noteStarts(state, previous, now); };
  const rows = (id = 'abc') => director.checks.history(`all:check:${id}`);
  async function run(from, to, { step = halfMinute, asleep = () => false } = {}) {
    const times = [];
    for (let now = from.getTime(); now < to.getTime(); now += step) {
      const date = new Date(now), before = rows()[0]?.id;
      if (asleep(date)) continue;
      await director.tick(date);
      if (rows()[0]?.id !== before) times.push(`${date.getMonth() + 1}/${date.getDate()} ${date.toTimeString().slice(0, 5)}`);
    }
    return times;
  }
  return { ...fixture, director, state, use, run, rows };
}
const plan = more => { const { times, ...rest } = base; return { ...rest, ...(more.every ? {} : { times }), ...more }; };

test('schedules people ask for come at the right moments', () => {
  const next = (more, now, count) => { const times = []; for (let clock = now; times.length < count;) { const due = nextDue(plan(more), clock); if (!due) break; times.push(due.slice(5)); clock = new Date(due.replace(' ', 'T')); } return times; };
  const monday = at(1, 4, 8), cases = [
    [{ days: [1] }, ['01-04 09:00', '01-11 09:00'], 'Mondays at 09:00'],
    [{ days: [2, 4], times: ['10:00', '15:30'] }, ['01-05 10:00', '01-05 15:30', '01-07 10:00'], 'Tuesdays and Thursdays at 10:00 and 15:30'],
    [{ every: 120 }, ['01-04 10:00', '01-04 12:00', '01-04 14:00'], 'Every 2 hours'],
    [{ every: 45, between: ['09:00', '11:00'], days: [1, 2, 3, 4, 5] }, ['01-04 09:00', '01-04 09:45', '01-04 10:30', '01-05 09:00'], 'Every 45 minutes, 09:00–11:00, Weekdays'],
    [{ monthDays: [1] }, ['02-01 09:00', '03-01 09:00'], 'Monthly on the 1st at 09:00'],
    [{ monthDays: [31] }, ['01-31 09:00', '02-28 09:00', '03-31 09:00'], 'Monthly on the 31st at 09:00'],
    [{ monthDays: [-1] }, ['01-31 09:00', '02-28 09:00'], 'Monthly on the last day at 09:00'],
    [{ monthDays: [1, 2, 3, 4, 5, 6, 7], days: [1] }, ['01-04 09:00', '02-01 09:00', '03-01 09:00'], 'On the first Monday of the month at 09:00'],
    [{ monthDays: [-7, -6, -5, -4, -3, -2, -1], days: [5] }, ['01-29 09:00', '02-26 09:00'], 'On the last Friday of the month at 09:00'],
    [{ everyDays: 14, from: '2027-01-08' }, ['01-08 09:00', '01-22 09:00', '02-05 09:00'], 'Every other Friday at 09:00'],
    [{ daily: true, until: '2027-01-05' }, ['01-04 09:00', '01-05 09:00'], 'Daily at 09:00 until 2027-01-05'],
  ];
  for (const [more, times, words] of cases) { assert.deepEqual(next(more, monday, times.length), times, words); assert.equal(timing(plan(more)), words); }
  assert.equal(nextDue(plan({ days: [1], until: '2027-01-03' }), monday), null);
  assert.equal(workflowState(plan({ until: '2027-01-03' }), monday), 'Ended');
  assert.equal(nextRun({ ...plan({ every: 60 }), zone: 'Asia/Tokyo' }, new Date('2027-01-04T00:30:00Z')), '2027-01-04 10:00', 'told in the zone it was made for');
  assert.equal(lastDue(plan({ days: [6] }), at(1, 4, 8)), null);
  assert.equal(scheduleText({ source: 'briefing' }), 'Weekdays at 08:30');
});

test('two weeks of ticks run each time once, and clock changes neither skip nor repeat a day', async t => {
  const { use, run, rows, director } = await setup(t), clear = () => director.db.exec('DELETE FROM claims; DELETE FROM workflow_checks');
  use([{ ...base, times: ['09:00', '12:30', '16:00'] }], at(1, 3));
  assert.equal((await run(at(1, 4), at(1, 18), { step: 300_000 })).length, 30);
  for (const [from, to] of [['2027-03-13T12:00Z', '2027-03-15T12:00Z'], ['2027-11-06T12:00Z', '2027-11-08T12:00Z']]) {
    clear();
    use([{ ...base, daily: true, times: ['01:30'], zone: 'America/St_Johns' }], new Date(from), []);
    await run(new Date(from), new Date(to));
    assert.equal(rows().length, 2, `${from}: once on each of the two days`);
  }
});

test('resuming, moving or unpausing waits for the next time instead of making up a passed one', async t => {
  const { use, run, state } = await setup(t);
  use([base], at(1, 4, 15), []);
  assert.deepEqual(await run(at(1, 4, 15), at(1, 5, 9, 2)), ['1/5 09:00']);
  use([{ ...base, times: ['10:00'] }], at(1, 5, 12));
  assert.deepEqual(await run(at(1, 5, 12), at(1, 5, 12, 5)), []);
  assert.deepEqual(await run(at(1, 6, 9, 58), at(1, 6, 10, 2)), ['1/6 10:00']);
  state.directorPaused = true;
  assert.deepEqual(await run(at(1, 7, 9, 58), at(1, 7, 10, 2)), []);
  state.directorPaused = false; noteAllStarts(state, at(1, 7, 15));
  assert.deepEqual(await run(at(1, 7, 15), at(1, 7, 15, 5)), []);
  use([{ ...base, times: ['10:00'], prompt: 'Another wording' }], at(1, 8, 9, 59));
  assert.deepEqual(await run(at(1, 8, 9, 59), at(1, 8, 10, 2)), ['1/8 10:00'], 'other words keep the schedule');
});

test('a time the computer slept through is made up once, or reported when late is wrong', async t => {
  const { use, run, rows } = await setup(t), night = { ...base, daily: true, times: ['23:00'], mode: 'active' };
  const asleep = date => date >= at(1, 4, 22, 50) && date < at(1, 5, 7);
  use([{ ...night, onTime: true }], at(1, 4));
  assert.deepEqual(await run(at(1, 4, 20), at(1, 5, 8), { asleep }), ['1/5 07:00']);
  assert.match(rows()[0].message, /Missed/); assert.equal(rows()[0].attention, 1);
  use([{ ...night, id: 'abc', mode: 'observe', times: ['23:01'] }], at(1, 4, 1));
  assert.deepEqual(await run(at(1, 5, 7), at(1, 5, 7, 5)), ['1/5 07:00']);
  assert.match(rows()[0].message, /Would check/);
});

test('a start that fails for a moment is tried again, and then says so', async t => {
  const { use, run, rows, live, engine } = await setup(t), create = live.create.bind(live);
  let failures = 2; live.create = async (...args) => { if (failures-- > 0) throw new Error('No provider is ready.'); return create(...args); };
  use([{ ...base, mode: 'active' }], at(1, 4));
  assert.deepEqual(await run(at(1, 4, 8, 59), at(1, 4, 11)), ['1/4 09:00', '1/4 09:02', '1/4 09:12']);
  assert.equal(engine.runs.length, 1);
  failures = 99;
  await settle(engine, engine.runs[0]);
  assert.equal((await run(at(1, 5, 8, 59), at(1, 5, 11))).length, 3);
  assert.match(rows()[0].message, /^Needs attention · No provider/); assert.equal(rows()[0].attention, 1);
});

test('a hundred at the same minute all run, and years of checks stay small', async t => {
  const { use, director, live, engine } = await setup(t), many = Array.from({ length: 100 }, (_, index) => ({ ...base, id: index.toString(16) }));
  use(many, at(1, 4));
  const started = performance.now();
  await director.tick(at(1, 4, 9));
  assert.ok(performance.now() - started < 3000);
  assert.ok(many.every(item => director.history(workflowKey(item)).length === 1));
  for (let index = 0; index < 500; index++) director.checks.add('all:check:0', { message: 'x' });
  assert.equal(director.db.prepare("SELECT COUNT(*) n FROM workflow_checks WHERE owner='all:check:0'").get().n, 200);
  director.db.prepare("INSERT INTO claims(key,at) VALUES('all:old:observe:2020-01-01 09:00',1),('[\"ado\",\"tickets\",\"1\"]',1)").run();
  director.checks.tidy();
  assert.deepEqual(director.db.prepare('SELECT key FROM claims WHERE at=1').all().map(row => row.key), ['["ado","tickets","1"]'], 'a ticket is never picked up twice');
  assert.throws(() => policies(live, [...many, base]), /100/); assert.equal(engine.runs.length, 0);
});

test('a wish that cannot be kept is refused, never dropped in silence', async t => {
  const { live } = await setup(t), refused = (more, words) => assert.throws(() => policies(live, [{ ...base, ...more }]), words, JSON.stringify(more));
  refused({ weekly: true }, /Unknown workflow setting: weekly/); refused({ every: 60 }, /not both/); refused({ times: undefined, every: 2 }, /5 to 1,440/); refused({ days: [7] }, /0 \(Sunday\)/);
  refused({ days: [] }, /days/); refused({ monthDays: [0] }, /1 to 31/); refused({ between: ['09:00', '17:00'] }, /repeat/); refused({ everyDays: 14 }, /first date/); refused({ until: '2027-02-30' }, /YYYY/);
  refused({ from: '2027-02-02', until: '2027-02-01' }, /not before/); refused({ command: 'true' }, /permission/); refused({ execution: { provider: 'claude' } }, /model/); refused({ times: ['25:00'] }, /local times/);
  assert.throws(() => policies(live, [{ source: 'briefing', workspaceId: 'all', mode: 'observe', prompt: 'x' }]), /own instructions/);
});

test('a command decides first: no agent while all is well, one when it fails, and no second one for the same trouble', async t => {
  const { dir, use, director, engine, rows, state } = await setup(t), flag = join(dir, 'down'), check = { ...base, every: 60, times: undefined, mode: 'active', acts: true, command: `test ! -e '${flag}' || { echo "HTTP 503"; exit 7; }` };
  use([check], at(1, 4));
  const hour = async value => { await director.tick(at(1, 4, value)); await director.following; return rows()[0]; };
  assert.equal((await hour(9)).message, 'Nothing to do'); assert.equal(engine.runs.length, 0);
  writeFileSync(flag, '');
  assert.equal((await hour(10)).message, 'Started');
  const [run] = engine.runs; await settle(engine, run);
  assert.match(run.input, /Exit code 7\.\nHTTP 503/); assert.equal(run.readOnly, false);
  await director.tick(at(1, 4, 10, 1)); assert.equal(rows()[0].message, 'All fine.', 'the agent’s answer replaces Started');
  assert.match((await hour(11)).message, /Still the same/); assert.equal(engine.runs.length, 1);
  rmSync(flag); assert.equal((await hour(12)).message, 'Nothing to do');
  writeFileSync(flag, ''); await hour(13); assert.equal(engine.runs.length, 2, 'trouble that came back is new');
  await settle(engine, engine.runs[0]);
  state.workflows = [{ ...check, command: `echo "disk full"; exit 1` }]; await hour(14); assert.equal(engine.runs.length, 3, 'other trouble is new too');
  await settle(engine, engine.runs[0]);
  state.workflows = [{ ...check, every: undefined, times: ['15:00', '16:00'], command: `echo "disk full"; exit 1` }]; await hour(15); await settle(engine, engine.runs[0]); await hour(16);
  assert.equal(engine.runs.length, 5, 'a reminder at set times comes every time');
  assert.ok(existsSync(flag)); assert.deepEqual(Object.keys(state.workflowTrouble), ['all:check:abc']);
});

test('a plain reminder tells the owner without an agent', async t => {
  const { live, use, director, engine } = await setup(t), reminder = { ...base, mode: 'active', prompt: 'Pay the server bill', remind: true, monthDays: [1] };
  assert.throws(() => policies(live, [{ ...reminder, acts: true }]), /runs nothing/);
  use([reminder], at(1, 4));
  await director.tick(at(2, 1, 9));
  assert.equal(engine.runs.length, 0);
  assert.deepEqual([...attentionOf({ desktop: true, workflows: [reminder], workflowChecks: director.latest() }).titles.values()], ['Pay the server bill']);
});

test('it may change things only when the owner allowed that, whatever its text says', async t => {
  const { use, director, engine } = await setup(t), text = { mode: 'active', prompt: 'Check the site. Do not change any files.' };
  use([{ ...base, ...text }, { ...base, ...text, id: 'def', acts: true }], at(1, 4));
  await director.tick(at(1, 4, 9));
  const of = id => engine.runs.find(run => run.workflowKey === `all:check:${id}`);
  assert.deepEqual([of('abc').readOnly, of('def').readOnly], [true, false]);
});

test('news reaches the owner, silence stays silent, and a check that says nothing is shown', async t => {
  const { live, use, director, engine, rows } = await setup(t, { behavior: async options => behave(options) });
  let behave = null;
  const hourly = { ...base, every: 60, times: undefined, mode: 'active' }, result = args => live.workflowTool.call(engine.runs[0], { action: 'result', ...args });
  use([hourly], at(1, 4));
  const go = async (hour, act) => { behave = async () => { await act?.(); return { outcome: 'completed', sessionId: 's', summary: '**All fine.**\nMore.' }; }; await director.tick(at(1, 4, hour)); await settle(engine, engine.runs[0]); await director.tick(at(1, 4, hour, 1)); return rows()[0]; };
  const notices = () => attentionOf({ desktop: true, runs: [], board: {}, workflows: [hourly], workflowChecks: director.latest() });
  assert.deepEqual([(await go(9, () => result({ news: false, line: 'Nothing changed' }))).attention, notices().asks.size], [0, 0]);
  const news = await go(10, () => result({ news: true, line: 'The site is down' }));
  assert.equal(news.message, 'The site is down'); assert.deepEqual([...notices().titles.values()], ['The site is down']); assert.equal(notices().count, 0, 'news asks nothing');
  assert.deepEqual([(await go(11)).message, rows()[0].attention], ['All fine.', 2]);
  await assert.rejects(live.workflowTool.call({ id: 'x', status: 'implementing' }, { action: 'result', news: true, line: 'x' }), /workflow started/);
});

test('it stops for good once what it waited for has happened', async t => {
  const { live, use, director, engine, state } = await setup(t, { behavior: async () => { await live.workflowTool.call(engine.runs[0], { action: 'result', news: false, line: 'All 10 photos are there', finished: true }); return { outcome: 'completed', sessionId: 's', summary: 'Done' }; } });
  use([{ ...base, mode: 'active' }], at(1, 3));
  await director.tick(at(1, 4, 9)); await settle(engine, engine.runs[0]);
  assert.equal(workflowState(state.workflows[0]), 'Active', 'an agent that is done with its turn does not end a daily workflow');
  use([{ ...base, mode: 'active', ends: true, times: ['10:00'] }], at(1, 4, 9, 30)); engine.runs.splice(0);
  await director.tick(at(1, 4, 10)); await settle(engine, engine.runs[0]);
  assert.equal(workflowState(state.workflows[0]), 'Finished'); assert.equal(director.latest()['all:check:abc'].attention, 2, 'the end is always news');
  await director.tick(at(1, 5, 9)); assert.equal(engine.runs.length, 1);
  await live.settingsRegistry.set('director.workflows', [{ ...state.workflows[0], paused: false }]);
  assert.equal(workflowState(state.workflows[0]), 'Active');
});

test('a check that did not finish says why, and old check chats go while the owner’s stay', async t => {
  const { live, use, director, engine, rows, state } = await setup(t, { behavior: () => ({ outcome: 'blocked', sessionId: 's', summary: 'DISPATCH_BLOCKED: Which folder should I look in?' }) }), gone = [];
  director.checks.forget = async id => { gone.push(id); };
  use([{ ...base, mode: 'active' }], at(1, 4));
  await director.tick(at(1, 4, 9)); await settle(engine, engine.runs[0]); await director.tick(at(1, 4, 9, 1));
  assert.match(rows()[0].message, /Which folder/); assert.equal(rows()[0].told, 1);
  const [asking] = engine.runs, copy = (id, more) => ({ ...asking, id, status: 'ready', summary: 'Fine', question: undefined, ...more });
  engine.runs.push(...Array.from({ length: 52 }, (_, index) => copy(`r${index}`)), copy('followed', { supersededBy: 'x' }), copy('kept', { status: 'blocked' }));
  director.checks.add('all:check:abc', { message: 'Started', run: 'r0' }); director.checks.settle();
  assert.deepEqual(gone, ['r49', 'r50', 'r51']); assert.equal(live.director, director); assert.ok(state.workflows.length);
  engine.runs.splice(1);
});

test('a chosen model that is gone is replaced, and the result says so', async t => {
  const { use, director, engine, rows } = await setup(t);
  use([{ ...base, mode: 'active', execution: { provider: 'claude', model: 'no-such-model' } }], at(1, 4));
  await director.tick(at(1, 4, 9)); await settle(engine, engine.runs[0]); await director.tick(at(1, 4, 9, 1));
  assert.equal(rows()[0].message, 'All fine. · no-such-model is not available, another model did this');
});

test('a chat may offer a workflow, a read-only chat and a workflow’s own turn may not', async t => {
  const { live, use, director, engine } = await setup(t), offer = /ends? with one plain sentence that offers it/;
  use([{ ...base, mode: 'active' }], at(1, 4)); await director.tick(at(1, 4, 9));
  const [own] = engine.runs, chat = { ...own, workflowKey: undefined, readOnly: false, ownerAccess: true };
  live.toolCalls.tools = () => [{ kind: 'workflow' }];
  live.readOnlyTurn = () => false; assert.match(live.answerPrompt(chat), offer); assert.doesNotMatch(live.answerPrompt(own), offer);
  live.readOnlyTurn = () => true; assert.doesNotMatch(live.answerPrompt(chat), offer); assert.match(live.answerPrompt(chat), /Never set up cron/);
  await settle(engine, own);
});

test('an agent sets one up with a single yes, and can list, change, pause and remove it', async t => {
  const { live, engine, state, project } = await setup(t), run = await settle(engine, await live.create({ projectId: project.id, input: 'every monday at 9 check the list', kind: 'answer' })), asked = [];
  let reply = 'Start it';
  live.interactions.request = async (_, { questions: [question] }) => { asked.push(question); return { answers: { workflow: { answers: [reply] } } }; };
  const call = args => live.workflowTool.call(run, args), wish = { action: 'create', title: 'Monday list', prompt: 'Read /srv/list.md and say what is open', days: [1], times: ['09:00'] };
  const { id, next } = await call(wish);
  assert.match(next, /^\d{4}-\d{2}-\d{2} 09:00$/); assert.match(asked[0].question, /Mondays at 09:00\. It only reads files\.\n\nRead \/srv\/list\.md/);
  assert.equal(state.workflows[0].paused, undefined); assert.ok(state.workflowSince[id]);
  await assert.rejects(call(wish), /already has this one/);
  await call({ action: 'change', id, days: [2], times: ['10:00'] });
  assert.deepEqual([timing(state.workflows[0]), state.workflows.length, state.workflows[0].prompt], ['Tuesdays at 10:00', 1, wish.prompt]);
  await call({ action: 'change', id, every: 120 }); assert.equal(timing(state.workflows[0]), 'Every 2 hours');
  await call({ action: 'pause', id }); assert.equal((await call({ action: 'list' })).workflows[0].state, 'Paused');
  reply = 'Resume it'; await call({ action: 'resume', id }); assert.equal((await call({ action: 'list' })).workflows[0].state, 'Active');
  reply = 'No';
  assert.equal((await call({ ...wish, prompt: 'Another' })).saved, false); assert.equal((await call({ action: 'remove', id })).changed, false); assert.equal(state.workflows.length, 1);
  reply = 'Save it paused'; await call({ ...wish, prompt: 'Later' }); assert.equal(state.workflows[1].paused, true);
  reply = 'Remove it'; await call({ action: 'remove', id }); assert.equal(state.workflows.length, 1);
  await assert.rejects(call({ action: 'create', prompt: 'x' }), /Say when/); await assert.rejects(call({ ...wish, prompt: 'y', until: '2020-01-01' }), /never comes/);
  await assert.rejects(call({ action: 'pause', id: 'nope' }), /no workflow nope/);
  await assert.rejects(live.workflowTool.call({ ...run, workflowKey: 'k' }, wish), /only list and give its result/, 'a workflow cannot breed others');
  Object.defineProperty(live, 'modelCatalog', { value: { models: [{ provider: 'claude', model: 'sonnet', displayName: 'Sonnet' }] } }); reply = 'Start it';
  const { id: other } = await call({ ...wish, prompt: 'Timesheet', everyDays: 14, days: [5], model: 'Sonnet' }), made = state.workflows.find(item => workflowKey(item) === other);
  assert.deepEqual([timing(made), made.execution], ['Every other Friday at 09:00', { provider: 'claude', model: 'sonnet' }]);
  await assert.rejects(call({ ...wish, prompt: 'z', model: 'gpt' }), /claude\/sonnet/);
  asked.length = 0; reply = 'No'; await call({ ...wish, prompt: 'Often', every: 15, days: undefined, times: undefined }); assert.match(asked[0].question, /96 times a day/);
});

test('Claude Code’s own timers are off, because they end with the turn', () => {
  const args = claudeArgs({ desktop: true, sessionId: 's', fullAccess: true }), off = args.slice(args.indexOf('--disallowedTools'));
  for (const name of ['CronCreate', 'ScheduleWakeup']) assert.ok(off.includes(name), name);
  assert.ok(toolSet({ workflow: true }).includes(workflowTool)); assert.ok(!toolSet({}).includes(workflowTool));
});

test('checks do not bury the chats: only the latest news of each workflow is listed', () => {
  const entry = (id, more = {}, state = 'awaiting') => { const run = { id, createdAt: `2027-01-04T0${id}:00:00Z`, projectId: null, ...more }; return { key: id, state, latest: run, chain: [run], item: {}, title: id }; };
  const of = news => ({ workflow: { key: 'k', news } }), context = { groups: [], projects: [], homeProjectId: 'home' };
  const rows = chatSections([entry('1'), entry('2', of(true)), entry('3', of(false)), entry('4', of(true)), entry('5', of(null), 'active'), entry('6', of(null), 'decision')], context).rows.map(row => row.key);
  assert.deepEqual(rows.sort(), ['1', '4', '6']);
});

test('the editor keeps every schedule it can show, and changing the kind leaves nothing behind', () => {
  for (const kind of Object.keys(repeatKinds)) { const draft = { source: 'check', days: [3], every: 5, ...changeKind({ source: 'check' }, kind, at(1, 4)) }; assert.equal(kindOf(draft), kind); assert.ok(scheduleText({ source: 'check', ...scheduleOf(draft) })); }
  assert.equal(kindOf({ monthDays: [1], days: [1] }), 'mixed');
  assert.deepEqual([monthDaysFrom('1, 15, last'), monthDaysFrom('32'), monthDaysFrom('')], [[1, 15, -1], null, null]);
});
