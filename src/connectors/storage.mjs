import { stat, statfs } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { InputError } from '../engine.mjs';
import { permitted } from './settings.mjs';

const maxItems = 200, maxOptions = 6;
const text = (value, limit) => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;
const size = value => Number.isFinite(value) && value >= 0;
const key = value => typeof value === 'string' && Boolean(value) && value.length <= 1000;
const unique = list => new Set(list.map(({ id }) => id)).size === list.length;

function flag(value) {
  if (![undefined, true, false].includes(value)) throw new Error('measuring must be true or false');
  return value === true;
}

function readOption(option) {
  if (!key(option?.id) || !text(option.label, 60) || !size(option.bytes)) throw new Error('an option needs an id, a label and its bytes');
  return { id: option.id, label: text(option.label, 60), bytes: option.bytes, note: text(option.note, 200), blocked: text(option.blocked, 200) };
}

function readItem(item) {
  if (!key(item?.id) || !text(item.name, 120) || !size(item.bytes)) throw new Error('an item needs an id, a name and its bytes');
  const options = item.options ?? [];
  if (!Array.isArray(options) || options.length > maxOptions) throw new Error(`an item takes at most ${maxOptions} options`);
  const read = options.map(readOption);
  if (!unique(read)) throw new Error('two options share an id');
  const known = { id: item.id, name: text(item.name, 120), detail: text(item.detail, 200), bytes: item.bytes };
  return flag(item.measuring) ? { ...known, measuring: true, options: [] } : { ...known, options: read };
}

// An item still being measured has no choices yet, since nobody can confirm a size that is not known.
// What storage.list answers, in the one shape the screen shows. Everything counts towards the total; the largest are listed.
export function readStorage(answer) {
  if (!Array.isArray(answer?.items)) throw new Error('it needs an items list');
  if (answer.path !== undefined && !(typeof answer.path === 'string' && isAbsolute(answer.path))) throw new Error('path must be an absolute folder');
  const items = answer.items.map(readItem).sort((a, b) => b.bytes - a.bytes);
  if (!unique(items)) throw new Error('two items share an id');
  return { path: answer.path ?? null, measuring: flag(answer.measuring) || items.some(({ measuring }) => measuring), bytes: items.reduce((sum, item) => sum + item.bytes, 0), items: items.slice(0, maxItems), hidden: Math.max(0, items.length - maxItems) };
}

// Some file systems give one disk several device numbers, so equal sizes also mean the same disk.
export async function driveOf(path, dataDir) {
  if (!path) return null;
  try {
    const [there, here, disk, own] = await Promise.all([stat(path), stat(dataDir), statfs(path), statfs(dataDir)]);
    return { path, freeBytes: disk.bavail * disk.bsize, separate: there.dev !== here.dev && !(disk.blocks === own.blocks && disk.bfree === own.bfree) };
  } catch { return { path, freeBytes: null, separate: true }; }
}

export class ConnectorStorage {
  constructor(live) { this.live = live; this.scans = new Map(); this.listed = new Map(); }
  get service() { return this.live.connectors; }
  allowed(connector, action) { return permitted(null, this.service.global, connector, action); }
  found() {
    return this.live.registry.withHook('storage.list').filter(({ connector, action }) => this.service.inUse(this.live.projects, connector.id) && this.allowed(connector, action));
  }
  sources() {
    return this.found().map(({ connector }) => {
      const remove = this.live.registry.hook(connector.id, 'storage.remove');
      return { id: connector.id, name: connector.name, icon: connector.icon ?? null, remove: remove && { action: remove.action, label: connector.actions[remove.action].label, permitted: this.allowed(connector, remove.action) } };
    });
  }
  connector(id) {
    const found = this.found().find(({ connector }) => connector.id === id);
    if (!found) throw new InputError('That connector does not report its storage here.', 404);
    return found.connector;
  }
  async list(id) {
    const connector = this.connector(id);
    if (!this.scans.has(id)) this.scans.set(id, this.measure(connector).finally(() => this.scans.delete(id)));
    return this.scans.get(id);
  }
  async measure({ id, name }) {
    const answer = await this.service.invoke(null, id, 'storage.list', []).catch(error => { throw new InputError(error.message?.slice(0, 800) || `${name} did not say why.`, 409); });
    let storage;
    try { storage = readStorage(answer); } catch (error) { throw new InputError(`${name} reported its storage in a way dispatch cannot read: ${error.message}.`, 409); }
    this.listed.set(id, storage.items);
    const { path, ...rest } = storage;
    return { ...rest, drive: await driveOf(path, this.live.engine.dataDir) };
  }

  // Only what the owner was just shown can be removed, so a changed or invented request finds nothing.
  async remove(input) {
    if (input?.confirmed !== true) throw new InputError('Confirm before dispatch deletes it.');
    const connector = this.connector(input.connector), item = this.listed.get(connector.id)?.find(({ id }) => id === input.item), option = item?.options.find(({ id }) => id === input.option);
    if (!option) throw new InputError('This list is out of date. Measure again, then choose what to delete.', 409);
    if (option.blocked) throw new InputError(option.blocked, 409);
    const answer = await this.service.invoke(null, connector.id, 'storage.remove', [{ item: item.id, option: option.id }]).catch(error => { throw new InputError(error.message.slice(0, 800), error.status ?? 409); });
    this.listed.delete(connector.id);
    return { item: item.name, option: option.label, bytes: size(answer?.bytes) ? answer.bytes : null, finished: answer?.finished !== false };
  }
}
