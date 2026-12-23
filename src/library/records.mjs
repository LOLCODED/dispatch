import { createHash } from 'node:crypto';
import { redact } from '../redact.mjs';
import { readyDelivery } from '../when-ready.mjs';
import { unpushed } from './checkouts.mjs';

const travelling = ['name', 'baseBranch', 'whenReady', 'trackRemote', 'review', 'verify', 'memory', 'dispatchCoAuthor', 'instructions', 'protectedPaths'];
const commandFields = ['validation', 'setup', 'checkScopes'], atOnce = 8, minuteMs = 60_000;
const defaults = { whenReady: 'suggested', trackRemote: true, review: false, verify: true, memory: true, dispatchCoAuthor: true, instructions: [], protectedPaths: [] };
const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);
const hasSecret = value => { const text = JSON.stringify(value); return redact(text) !== text; };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

export const recordId = value => digest(value);
export const hasCommands = commands => Boolean(commands) && commandFields.some(field => commands[field]?.length);
export const commandsKey = commands => hasCommands(commands) ? digest(commands) : null;

export const settingsOf = project => Object.fromEntries(travelling.map(field => [field, field === 'instructions' ? (project.instructions ?? []).filter(line => !hasSecret(line)) : project[field] ?? defaults[field] ?? null]));
export function commandsOf(project) {
  const commands = Object.fromEntries(commandFields.map(field => [field, project[field] ?? []]));
  return hasSecret(commands) ? null : commands;
}
const changedSince = (before, now) => before ? Object.fromEntries(travelling.filter(field => !same(before[field], now[field])).map(field => [field, now[field]])) : {};

async function inGroups(items, work) {
  for (let start = 0; start < items.length; start += atOnce) await Promise.all(items.slice(start, start + atOnce).map(work));
}

// The list of repositories that belongs to a profile, with the settings each one has on every device, and which device
// has a copy. Commands travel too, but a device runs them only after its owner allowed them there.
export class LibraryRecords {
  allowed = new Map();
  constructor({ live, sync }) { Object.assign(this, { live, sync }); }

  agreed(id) { return this.sync.profile.agreedOne('repository', id); }
  repository(id) { const record = this.sync.records.get('repository', id); return record && !record.body.deleted ? record.body : null; }

  // One entry for each repository on this device. A second checkout of the same one adds nothing to the list.
  async here() {
    const { live, sync } = this, home = live.homeProject()?.id, found = new Map();
    for (const project of live.projects.filter(item => item.id !== home)) {
      const remote = project.git === false ? null : await sync.remotes.of(project.repositoryPath), id = remote ? recordId(remote) : project.id;
      if (!found.has(id)) found.set(id, { id, project, remote });
    }
    return found;
  }

  async level() {
    const here = await this.here(), shared = [...here.values()].filter(item => item.remote);
    for (const item of shared) await this.levelOne(item, this.agreed(item.id)).catch(error => console.error(`Repository ${item.project.name}:`, error.message));
    await this.levelCopies(shared);
  }

  // A setting changed here since both sides last agreed goes to the others. Everything else comes from them.
  async levelOne({ id, project, remote }, agreed) {
    const known = agreed?.mark ? JSON.parse(agreed.mark) : null, stored = this.repository(id), mine = settingsOf(project), commands = commandsOf(project);
    if (known && stored && same(agreed.body, stored) && same(known, { settings: mine, commands }) && !this.allowed.has(id)) return;
    const changedCommands = known ? !same(known.commands, commands) : !hasCommands(stored?.commands);
    const settings = stored ? { ...stored.settings, ...changedSince(known?.settings, mine) } : mine;
    const body = { remote, place: stored?.place ?? await this.sync.remotes.place(project.repositoryPath), icon: stored?.icon ?? this.icon(project), settings, commands: stored && !changedCommands ? stored.commands : commands };
    const applied = same(settings, mine) ? project : await this.apply(project, settings), now = await this.allowTrusted(id, applied, body);
    if (!same(stored, body)) this.sync.record('repository', id, body);
    this.sync.profile.agree('repository', id, body, { mark: JSON.stringify({ settings: settingsOf(now), commands: commandsOf(now) }), local: agreed?.local ?? null });
  }

  icon(project) {
    const { registry, connectors } = this.live;
    return registry.withHook('project.create').find(({ connector }) => connector.icon && connectors.active(project, connector.id))?.connector.icon ?? null;
  }

  // Lines that look like a secret never left the device that has them, so they stay there when the rest is replaced.
  async apply(project, settings) {
    const { branches } = await this.live.inspect(project.repositoryPath), own = (project.instructions ?? []).filter(hasSecret);
    const baseBranch = branches.includes(settings.baseBranch) ? settings.baseBranch : project.baseBranch;
    return this.live.saveProject({ ...project, ...settings, baseBranch, instructions: [...settings.instructions, ...own], confirmed: true }, project.id);
  }

  // Commands another device added, until the owner has allowed or declined exactly these ones here.
  waiting(id, project) {
    const commands = this.repository(id)?.commands, key = commandsKey(commands);
    return key && this.agreed(id)?.local !== key && !same(commands, commandsOf(project)) ? { key, commands } : null;
  }
  key(project) { return commandsKey(commandsOf(project)); }
  settle(id, key) { const row = this.agreed(id); this.sync.profile.agree('repository', id, row.body, { mark: row.mark, local: key }); }
  async decide(id, project, { key, allow }) {
    const waiting = this.waiting(id, project);
    if (!waiting || waiting.key !== key) return false;
    if (allow) await this.live.saveProject({ ...project, ...waiting.commands, confirmed: true }, project.id);
    this.settle(id, key);
    return true;
  }
  async allowTrusted(id, project, { commands }) {
    if (!this.allowed.has(id) || this.allowed.get(id) !== commandsKey(commands)) return project;
    this.allowed.delete(id);
    return this.live.saveProject({ ...project, ...commands, confirmed: true }, project.id);
  }

  // When a chat last used each repository, to the minute, so an unchanged list is not sent again.
  lastUsed() {
    const used = new Map();
    for (const run of this.live.engine.runs) for (const id of [run.projectId, ...(run.linked ?? []).map(member => member.projectId)]) used.set(id, Math.max(used.get(id) ?? 0, Math.floor((Date.parse(run.createdAt) || 0) / minuteMs) * minuteMs));
    return used;
  }
  async levelCopies(shared) {
    const { records, device, thisDevice } = this.sync, kept = new Set(), used = this.lastUsed();
    await inGroups(shared, async ({ id, project, remote }) => {
      const copy = recordId([remote, thisDevice.id]), body = { remote, unpushed: await unpushed(project), usedAt: used.get(project.id) ?? 0, waiting: Boolean(this.waiting(id, project)), delivery: readyDelivery(project, this.live.connectorList).delivery };
      kept.add(copy);
      if (!same(records.get('copy', copy)?.body, body)) this.sync.record('copy', copy, body);
    });
    for (const record of records.of('copy')) if (record.device === device.id && !record.body.deleted && !kept.has(record.id)) this.sync.record('copy', record.id, { deleted: true });
  }
}
