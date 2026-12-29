import { deviceName } from '../devices/grants.mjs';
import { InputError } from '../engine.mjs';
import { validRecord } from './records.mjs';

const pageSize = 200, maxAheadMs = 300_000;
export const keeperId = 'server', syncVersion = 6;
const needs = { push: 'profile', changes: 'profile', erase: 'profile', slot: 'profile', offer: 'profile', stored: 'profile', connection: 'manage', made: 'manage', jobs: 'manage', terminals: 'manage', needs: 'manage', run: 'run', runs: 'run', command: 'run', diff: 'run', file: 'run', repository: 'run' };

// One profile, kept on this device for the others that may open it. The device's front door decides who gets here and
// says what they may do; this only knows its own profile.
export class ProfileKeeper {
  constructor({ db, records, identity, runs, details, sync }) {
    Object.assign(this, { records, identity, runs, details, sync });
    db.exec('CREATE TABLE IF NOT EXISTS run_slots (key TEXT PRIMARY KEY, device TEXT NOT NULL, at INTEGER NOT NULL)');
    this.takeSlot = db.prepare('INSERT OR IGNORE INTO run_slots VALUES (?,?,?)');
    this.slotOwner = db.prepare('SELECT device FROM run_slots WHERE key=?');
    this.dropSlots = db.prepare('DELETE FROM run_slots WHERE at<?');
  }

  push(device, { records }) {
    if (!Array.isArray(records) || records.length > pageSize || !records.every(validRecord)) throw new InputError('Unsupported sync records. Update dispatch on both sides.');
    const latest = Date.now() + maxAheadMs;
    if (records.some(record => record.at > latest)) throw new InputError('This device’s clock is ahead. Correct its time, then sync again.');
    const kept = records.filter(record => this.mayWrite(device, record)).filter(({ kind, id, at, body, by }) => this.records.put({ kind, id, at, body, device: device.id, deviceName: deviceName(by) ?? device.name }));
    if (kept.length) this.sync?.schedule(0);
    return { kept: kept.length, last: this.records.last() };
  }
  // A schedule that runs here is work on this device, so it needs that permission too.
  mayWrite(device, { kind, id, body }) {
    if (kind !== 'workflow' || device.access.includes('run')) return true;
    return body.runsOn !== keeperId && this.records.get(kind, id)?.body.runsOn !== keeperId;
  }

  changes({ since, seen, sent, sentMark }) {
    if (!Number.isSafeInteger(since) || since < 0) throw new InputError('Unsupported sync position.');
    const records = this.records.since(since, pageSize);
    return { records: records.map(({ unsent, ...record }) => record), next: records.at(-1)?.seq ?? since, rewound: this.records.rewound(since, seen) || Number.isSafeInteger(sent) && this.records.rewound(sent, sentMark), more: records.length === pageSize };
  }

  // The first one to ask for a scheduled time gets it, wherever the workflow is moving from or to.
  slot(device, { key }) {
    if (typeof key !== 'string' || !key || key.length > 200) throw new InputError('Unsupported schedule.');
    this.dropSlots.run(Date.now() - 40 * 86_400_000);
    this.takeSlot.run(key, device.id, Date.now());
    return { yours: this.slotOwner.get(key).device === device.id };
  }

  // A repository of the profile someone puts on this device. Its commands may run here at once only when the device that
  // asked manages this one, because it can already change everything here.
  async repository(device, { action, remote, name, place, allow }) {
    if (this.sync.limit === 'off') throw new InputError(`${this.sync.device.name} does not run chats for others. Turn that on in its settings, under Devices.`, 409);
    if (action === 'plugin' && !device.access.includes('manage')) throw new InputError('This device has not been allowed to do that.', 403);
    if (action === 'plugin') return this.sync.library.plugins.receive({ remote, place });
    if (action === 'offered') return this.sync.library.hosts.list();
    if (typeof remote !== 'string' || typeof name !== 'string' || !name.trim() || name.length > 100) throw new InputError('Unsupported repository. Update dispatch on both sides.');
    return this.sync.library.receive({ remote, name, place, allow: device.access.includes('manage') ? allow : null });
  }

  async perform(device, action, data) {
    const need = needs[action];
    if (need && !device.access.includes(need)) throw new InputError('This device has not been allowed to do that.', 403);
    if (need === 'profile') this.sync?.keep();
    const actions = {
      stored: () => this.identity.ensure(), offer: () => this.identity.adopt(data), describe: () => this.details.read(), made: () => this.details.made(data.ids), jobs: () => this.details.jobs(), terminals: () => this.details.openTerminals(), needs: () => this.details.needs(), connection: () => this.details.setConnection(data),
      push: () => this.push(device, data), changes: () => this.changes(data), erase: () => ({ erased: this.records.eraseDevice(device.id) }), slot: () => this.slot(device, data),
      run: () => this.runs.accept(device, data), runs: () => this.runs.list(device, data).then(chats => ({ chats, marks: this.runs.marks(device, data.profile) })), command: () => this.runs.command(device, data), diff: () => this.runs.diff(device, data), file: () => this.runs.file(device, data), repository: () => this.repository(device, data),
      forget: () => { this.runs.forgetDevice(device.id); return { forgotten: true }; },
    };
    if (!Object.hasOwn(actions, action)) throw new InputError('Not found', 404);
    return actions[action]();
  }
}
