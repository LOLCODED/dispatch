import { randomUUID } from 'node:crypto';
import { noteStarts, policies } from '../workflow-policy.mjs';
import { InputError } from '../engine.mjs';
import { validHome } from '../widget-layout.mjs';
import { workflowKey } from '../workflow-definition.mjs';
import { keeperId } from './keeper.mjs';
import { Portable } from './portable.mjs';

const kinds = ['widget', 'home', 'project', 'workflow'], homeId = '0', deleted = { deleted: true };
const read = row => ({ ...row, body: JSON.parse(row.body) });
const widgetMark = ({ title, html, reads }) => JSON.stringify([title, html, reads]);

// Keeps widgets, the Home layout, projects and workflows level wherever a stored profile is open. It remembers what each side last
// agreed on, so a change, a removal and something this computer has not seen yet are never mistaken for each other.
export class ProfileRecords {
  problems = new Map();
  constructor({ live, sync, remotes }) {
    Object.assign(this, { live, sync, portable: new Portable(live, remotes) });
    const { db } = live.engine.store;
    db.exec('CREATE TABLE IF NOT EXISTS profile_agreed (kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, local TEXT, mark TEXT, PRIMARY KEY (kind, id))');
    this.every = db.prepare('SELECT * FROM profile_agreed WHERE kind=?');
    this.one = db.prepare('SELECT * FROM profile_agreed WHERE kind=? AND id=?');
    this.write = db.prepare('REPLACE INTO profile_agreed VALUES (?,?,?,?,?)');
    this.empty = db.prepare('DELETE FROM profile_agreed');
  }
  get state() { return this.live.engine.store.state; }
  agreed(kind) { return new Map(this.every.all(kind).map(row => [row.id, read(row)])); }
  agreedOne(kind, id) { const row = this.one.get(kind, id); return row ? read(row) : null; }
  agree(kind, id, body, { local = null, mark = null } = {}) { this.write.run(kind, id, JSON.stringify(body), local, mark); }
  forget() { this.empty.run(); this.problems.clear(); }

  // What this computer holds now. The mark tells whether it changed here; the body is only worked out when it did.
  local(kind) {
    if (kind === 'widget') return this.live.widgets.items.map(item => ({ id: item.id, mark: widgetMark(item), body: () => this.portable.widget(item) }));
    if (kind === 'home') return Object.hasOwn(this.state.preferences ?? {}, 'desktop.home') ? [{ id: homeId, mark: JSON.stringify(this.live.settingsRegistry.get('desktop.home')), body: () => ({ items: this.live.settingsRegistry.get('desktop.home') }) }] : [];
    if (kind === 'project') return this.portable.groups.map(group => ({ id: group.id, mark: JSON.stringify(group), body: before => this.portable.group(group, before) }));
    const known = new Map([...this.agreed('workflow').values()].filter(row => row.local).map(row => [row.local, row.id]));
    return (this.state.workflows ?? []).map(policy => {
      const local = workflowKey(policy);
      return { id: known.get(local) ?? randomUUID(), local, mark: JSON.stringify(policy), body: () => this.portable.workflow(policy, this.sync.device.id) };
    });
  }

  async collect() {
    for (const kind of kinds) {
      const items = this.local(kind), agreed = this.agreed(kind), present = new Set(items.map(item => item.id));
      for (const { id, body, ...held } of items) if (agreed.get(id)?.mark !== held.mark) this.share(kind, id, await body(agreed.get(id)?.body), held);
      for (const [id, row] of agreed) if (row.mark && kind !== 'home' && !present.has(id)) this.share(kind, id, deleted);
    }
  }
  share(kind, id, body, held) {
    this.sync.record(kind, id, body);
    this.agree(kind, id, body, held);
  }

  async apply() {
    const records = this.sync.records.all();
    for (const kind of kinds) {
      const agreed = this.agreed(kind);
      for (const record of records.filter(item => item.kind === kind)) {
        const before = agreed.get(record.id), waiting = kind === 'workflow' && record.body.runsOn === this.sync.device.id && !before?.local;
        if (waiting || JSON.stringify(before?.body) !== JSON.stringify(record.body)) await this.take(kind, record, before);
      }
    }
    await this.findRepositories();
    await this.findProjectRepositories();
  }

  async take(kind, record, before) {
    if (kind === 'widget') await this.takeWidget(record);
    if (kind === 'home') await this.takeHome(record);
    if (kind === 'project') await this.takeProject(record);
    if (kind === 'workflow') await this.takeWorkflow(record, before);
  }

  async takeHome({ id, body }) {
    if (!validHome(body.items)) return;
    await this.live.settingsRegistry.set('desktop.home', body.items);
    this.agree('home', id, body, { mark: JSON.stringify(this.live.settingsRegistry.get('desktop.home')) });
  }

  // One this device cannot hold, such as one too many, is left out rather than stopping everything else.
  async takeProject({ id, body }) {
    const { groups } = this.portable, existing = groups.find(group => group.id === id), group = body.deleted ? null : await this.portable.localGroup(id, body, existing);
    const next = !group ? groups.filter(item => item !== existing) : existing ? groups.map(item => item === existing ? group : item) : [...groups, group];
    try { if (existing || group) await this.live.settingsRegistry.set('desktop.workspaces', next); } catch (error) { console.error(`Project ${body.name}:`, error.message); return this.agree('project', id, body); }
    this.agree('project', id, body, group ? { mark: JSON.stringify(group) } : {});
  }
  // A repository added here later joins the projects that already name it.
  async findProjectRepositories() {
    const agreed = this.agreed('project');
    for (const group of this.portable.groups) {
      const row = agreed.get(group.id);
      if (row?.mark !== JSON.stringify(group) || JSON.stringify(await this.portable.localGroup(group.id, row.body, group)) === row.mark) continue;
      await this.takeProject({ id: group.id, body: row.body });
    }
  }

  async takeWidget({ id, body }) {
    const { widgets } = this.live, existing = widgets.items.find(item => item.id === id);
    if (body.deleted) { if (existing) await widgets.delete(id); return this.agree('widget', id, body); }
    const reads = await this.portable.reads(body.reads), widget = existing ?? { id, runs: [], approved: null };
    Object.assign(widget, { title: body.title, html: body.html, createdAt: body.createdAt, updatedAt: body.updatedAt });
    if (!existing) widgets.items.push(widget);
    this.setReads(widget, reads);
    this.agree('widget', id, body, { mark: widgetMark(widget) });
  }
  // What a widget reads is approved on each computer. One that reads nothing has nothing to approve.
  setReads(widget, reads) {
    const text = JSON.stringify(reads);
    Object.assign(widget, { reads, approved: !reads.length || widget.approved === text ? text : null });
    this.live.engine.store.save();
  }
  async findRepositories() {
    for (const widget of this.live.widgets.items.filter(item => item.reads.some(read => read.projectId === null))) {
      const reads = await this.portable.reads(widget.reads), row = this.agreed('widget').get(widget.id);
      if (!row || JSON.stringify(reads) === JSON.stringify(widget.reads)) continue;
      this.setReads(widget, reads);
      this.agree('widget', widget.id, row.body, { mark: widgetMark(widget) });
    }
  }

  async takeWorkflow(record, before) {
    const { id, body } = record, mine = !body.deleted && body.runsOn === this.sync.device.id, earlier = before?.local ?? null;
    const { policy, problem } = mine ? await this.localPolicy(record, earlier) : {};
    if (problem) this.problems.set(id, problem); else this.problems.delete(id);
    if (policy || earlier) {
      const previous = this.state.workflows ?? [];
      this.state.workflows = [...previous.filter(item => workflowKey(item) !== earlier), ...(policy ? [policy] : [])];
      noteStarts(this.state, previous);
      this.live.engine.store.save();
    }
    this.agree('workflow', id, body, policy ? { local: workflowKey(policy), mark: JSON.stringify(policy) } : {});
  }

  // The device that keeps a profile runs what others put there once that is allowed on it. Any other computer takes no
  // work from others, so a workflow changed elsewhere stays paused here until someone resumes it on this computer.
  async localPolicy(record, earlier) {
    const foreign = record.device !== this.sync.device.id;
    if (foreign && this.sync.keeping && this.sync.limit === 'off') return { problem: 'This device does not run chats for others. Turn that on in its settings, under Devices.' };
    const { policy, missing } = await this.portable.localWorkflow(record.body);
    if (missing) return { problem: `${missing} is not set up on ${this.sync.device.name} yet.` };
    if ((this.state.workflows ?? []).some(item => workflowKey(item) === workflowKey(policy) && workflowKey(item) !== earlier)) return { problem: `${this.sync.device.name} already has that workflow.` };
    try { return { policy: policies(this.live, [foreign && !this.sync.keeping ? { ...policy, paused: true } : policy])[0] }; } catch (error) { return { problem: error.message }; }
  }

  recordOf(policy) {
    const local = workflowKey(policy), row = [...this.agreed('workflow').values()].find(item => item.local === local);
    return row ? this.sync.records.get('workflow', row.id) : null;
  }
  // A schedule another device put here gets no more access than a chat that device sends.
  limitFor(policy) { const record = this.recordOf(policy); return record && this.sync.keeping && record.device !== keeperId ? this.sync.limit : null; }

  async list() {
    const agreed = this.agreed('workflow'), rows = this.sync.records.of('workflow').filter(record => !record.body.deleted);
    return Promise.all(rows.map(async ({ id, body }) => ({
      id, key: agreed.get(id)?.local ?? null, runsOn: body.runsOn, place: this.sync.placeName(body.runsOn), here: body.runsOn === this.sync.device.id, zone: body.zone,
      policy: { ...body.policy, ...(await this.portable.localWorkflow(body)).policy }, scope: body.scope.all ? 'Global' : body.scope.group?.name ?? body.scope.repository?.name ?? '', problem: this.problems.get(id) ?? null,
    })));
  }

  // Changes a workflow wherever it runs. The computer or server it runs on takes the change at its next contact.
  async change(id, { policy, runsOn, paused, remove }) {
    const { device } = this.sync, existing = id ? this.sync.records.get('workflow', id) : null;
    if (id && (!existing || existing.body.deleted)) throw new InputError('Workflow not found. Refresh and try again.', 404);
    const from = existing?.body.runsOn, next = runsOn ?? from ?? device.id;
    if (next !== from && ![device.id, keeperId].includes(next)) throw new InputError('A workflow runs on this computer or on the device that keeps the profile.');
    if ([from, next].includes(keeperId) && !this.sync.mayRunOnServer) throw new InputError('That device has not allowed this computer to run anything on it.', 403);
    if (remove) { this.sync.record('workflow', id, deleted); return { id }; }
    if (policy) policies(this.live, [policy]);
    const base = policy ? await this.portable.workflow(policy, next) : { ...existing.body, runsOn: next }, body = { ...base, policy: { ...base.policy } };
    if (paused === true || !existing) body.policy.paused = true;
    if (paused === false) delete body.policy.paused;
    const target = id ?? randomUUID();
    this.sync.record('workflow', target, body);
    return { id: target };
  }
}
