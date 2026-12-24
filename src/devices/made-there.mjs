import { InputError } from '../engine.mjs';
import { recordId } from '../library/records.mjs';

const prefix = 'made:', pathOf = { create: '/api/starters', remote: '/api/starters/remote' };

// Repositories this profile had another device make. That device alone may have them, so they are known here by their id there.
export class MadeThere {
  constructor({ engine, servers }) { Object.assign(this, { engine, servers }); }
  get rows() { return this.engine.store.state.madeThere ?? []; }
  save(rows) {
    if (JSON.stringify(rows) === JSON.stringify(this.rows)) return;
    this.engine.store.state.madeThere = rows;
    this.engine.store.save();
  }
  list() { return this.rows.map(row => ({ ...row, id: prefix + row.id })); }
  ids(origin) { const ids = this.rows.filter(row => row.origin === origin).map(({ id }) => id); return ids.length ? ids : undefined; }
  row(id) { return this.rows.find(row => prefix + row.id === id); }

  // A device from before this existed answers nothing, so what is known stays.
  learn(origin, asked = [], found) {
    if (!Array.isArray(found)) return;
    this.save(this.rows.flatMap(row => {
      if (row.origin !== origin || !asked.includes(row.id)) return [row];
      const now = found.find(({ id }) => id === row.id);
      return now ? [{ ...row, name: now.name, remote: now.remote, problem: now.problem }] : [];
    }));
  }
  forget(origin) { this.save(this.rows.filter(row => row.origin !== origin)); }

  // What a chat about one names. Its id counts on the device that made it, its address anywhere else.
  repository(id) {
    if (!id?.startsWith(prefix)) return null;
    const row = this.row(id);
    if (!row) throw new InputError('That repository is no longer on the device that made it.', 409);
    const place = row.remote ? this.servers.sync.repositories.repository(recordId(row.remote))?.place ?? null : null;
    return { name: row.name, remote: row.remote, place, project: row.id };
  }

  ask(origin, path, input) {
    const { servers } = this, server = servers.find(origin);
    if (!server) throw new InputError('Choose one of your devices.', 404);
    return servers.remote(server).post(path, input);
  }
  async create({ origin, ...input }) {
    const made = await this.ask(origin, pathOf.create, input).catch(error => {
      if (error.refused || error.unsent) throw error;
      const name = this.servers.nameOf(origin);
      throw new InputError(`${name} stopped answering, so it is not known whether ${input.name} was made. Try again once ${name} is back: if it was made, the name is taken.`, 502);
    });
    const { id, name } = made.project;
    this.save([...this.rows.filter(row => row.id !== id), { id, origin, name, remote: null, problem: made.missing ?? null }]);
    this.servers.schedule(0);
    return { ...made, project: { ...made.project, id: prefix + id } };
  }
  async settle({ id, action }) {
    const row = this.row(id);
    if (!row) throw new InputError('That repository is no longer on the device that made it.', 404);
    const { problem } = await this.ask(row.origin, pathOf.remote, { project: row.id, action });
    this.save(this.rows.map(item => item.id === row.id ? { ...item, problem } : item));
    this.servers.schedule(0);
    return { problem };
  }
  act({ action, ...input }) { return action === 'create' ? this.create(input) : this.settle({ action, ...input }); }
}
