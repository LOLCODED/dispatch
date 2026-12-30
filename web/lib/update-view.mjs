const steps = { backup: 'Backing up', start: 'Starting again' }, moving = ['downloading', 'waiting', 'switching'];
const counted = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

function stateOf({ update, target, updateLater, own }, behind) {
  if (target?.state === 'failed' || own && update?.phase === 'failed') return 'failed';
  if (own && moving.includes(update?.phase)) return update.phase;
  if (target?.state === 'working') return target.progress?.phase ?? 'downloading';
  if (target?.state === 'next') return 'next';
  if (target?.state === 'later' || updateLater) return 'later';
  if (target?.state === 'done' || own && update?.phase === 'done') return 'done';
  return behind ? 'ready' : 'current';
}

// One line under a device, in the same words everywhere.
function lineOf(state, { update, progress, problem, wentBack }, newest) {
  if (state === 'downloading') return 'Downloading';
  if (state === 'waiting') return `Finishing ${counted(progress?.chats || 1, 'chat')}`;
  if (state === 'switching') return steps[progress?.step] ?? 'Starting again';
  if (state === 'failed') return wentBack ? `Still works, on ${update?.name ?? 'the old version'}` : problem;
  if (state === 'ready') return `${update.name} to ${newest.name.replace(/^Preview /, update.name.startsWith('Preview ') ? '' : '$&')}`;
  return { next: 'Next', later: 'When it’s back on', done: 'Updated', current: update?.name ?? '' }[state];
}
const percentOf = (state, progress) => ({ downloading: (progress?.percent ?? 0) * .8, waiting: 80, switching: progress?.step === 'start' ? 95 : 88, done: 100 })[state] ?? null;

function overall(rows) {
  const states = new Set(rows.map(row => row.state)), has = (...names) => names.some(name => states.has(name));
  if (has('downloading', 'switching')) return 'updating';
  if (has('waiting')) return 'waiting';
  if (has('next')) return 'updating';
  if (has('failed')) return 'failed';
  return has('ready') ? 'ready' : has('done') ? 'done' : 'current';
}

// What can be updated from here and how far it is. Only devices that let this one manage them take part.
export function updateView({ self = {}, servers = [], updating = [], server = null }) {
  const devices = [...servers.filter(item => item.access.includes('manage') && !item.revoked).map(item => ({ ...item, own: false })), { ...self, name: server ? self.name : 'This computer', origin: null, own: true }]
    .filter(({ update }) => update?.managed);
  const newest = devices.map(({ update }) => update.newer).filter(Boolean).sort((a, b) => b.build - a.build)[0] ?? null;
  const rows = devices.map(device => {
    const target = updating.find(({ origin }) => origin === device.origin), state = stateOf({ ...device, target }, Boolean(newest) && device.update.build < newest.build);
    const progress = device.own ? device.update : target?.progress, problem = target?.problem ?? device.update.problem, wentBack = target?.wentBack ?? device.update.wentBack;
    return { origin: device.origin, name: device.name, staysOn: device.staysOn, own: device.own, update: device.update, state, problem, line: lineOf(state, { update: device.update, progress, problem, wentBack }, newest), percent: percentOf(state, progress), wentBack: Boolean(wentBack), chats: progress?.chats ?? 0 };
  });
  const phase = overall(rows);
  if (phase === 'done') for (const row of rows) if (row.state === 'current') Object.assign(row, { state: 'done', line: 'Updated', percent: 100 });
  return { rows, newest, phase, own: rows.at(-1)?.own ? rows.at(-1) : null };
}

export const readyRows = view => view.rows.filter(({ state }) => ['ready', 'failed'].includes(state));
export const inSidebar = ({ phase, own }) => phase !== 'ready' || own?.state === 'ready';
export const updateLabel = count => count < 2 ? 'Update' : count === 2 ? 'Update both' : `Update all ${count}`;
const list = names => new Intl.ListFormat('en').format(names);
export function updateTitle({ phase, rows, newest, own }) {
  const named = (...states) => rows.filter(({ state }) => states.includes(state)), chats = rows.reduce((sum, row) => sum + (row.state === 'waiting' ? row.chats || 1 : 0), 0);
  if (phase === 'waiting') return `Waiting for ${chats === 1 ? 'one chat' : `${chats} chats`} to finish`;
  if (phase === 'updating') { const now = named('downloading', 'switching'); return `Updating ${list((now.length ? now : named('next')).map(({ name, own }) => own && name === 'This computer' ? 'this computer' : name))}`; }
  if (phase === 'failed') { const failed = named('failed'), [{ name, wentBack, update }] = failed; return failed.length > 1 ? `${list(failed.map(row => row.name))} were not updated` : wentBack ? `${name} went back to ${update.name}` : `${name} was not updated`; }
  if (phase === 'ready') return own?.state === 'ready' ? `dispatch ${newest.name} is ready` : `${list(named('ready').map(({ name }) => name))} can update to ${newest.name}`;
  return rows.length > 1 ? `Everything is on ${rows.at(-1).update.name}` : `dispatch is on ${rows[0]?.update.name ?? 'its newest version'}`;
}
