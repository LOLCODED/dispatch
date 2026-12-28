import { InputError } from '../engine.mjs';
import { Once } from '../once.mjs';
import { primaryId } from './catalog.mjs';

const mostAtOnce = 100, idShape = /^[a-f0-9-]{36}$/;
const byDevice = items => Map.groupBy(items, ({ origin }) => origin ?? null);

function checked({ id, action, items }) {
  if (!idShape.test(id ?? '') || !['fix', 'seen', 'answer'].includes(action) || !Array.isArray(items) || !items.length || items.length > mostAtOnce || !items.every(item => typeof item?.key === 'string')) throw new InputError('Unsupported request.');
  return { id, action, items };
}

// Deals with what is wrong on this device and on those it manages, in whichever profile. One that does not work out never stops the others.
export class NeedsEverywhere {
  once = new Once();
  constructor({ needs, servers, profiles }) { Object.assign(this, { needs, servers, profiles }); }

  async act(input) {
    const { id, action, items } = checked(input);
    const done = await Promise.all([...byDevice(items)].map(([origin, own]) => origin ? this.#there(origin, { id, action, items: own.map(({ key, profile, answers }) => ({ key, profile, answers })) }) : this.here({ id, action, items: own })));
    return { results: done.flatMap(({ results }) => results) };
  }
  async #there(origin, input) {
    try {
      const { results } = await this.servers.settle(origin, input);
      return { results: results.map(result => ({ ...result, origin })) };
    } catch (error) { return { results: input.items.map(({ key }) => ({ key, origin, problem: error.message })) }; }
  }

  // One after the other: two of them may be about the same chat. The key makes a request that arrives twice count once.
  async here(input) {
    const { id, action, items } = checked(input), results = [];
    for (const { key, profile, answers } of items) {
      try { results.push({ key, ...await this.once.do(`${id} ${key}`, () => this.#one(profile, { key, action, answers })) }); } catch (error) { results.push({ key, problem: error.status ? error.message : 'That did not work. Open it to see more.' }); }
    }
    return { results };
  }
  #one(profile, input) { return !profile || profile === primaryId ? this.needs.act(input) : this.profiles.call(profile, '/api/keeper/need', input); }
}
