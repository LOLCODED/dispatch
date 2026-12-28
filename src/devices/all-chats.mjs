import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ChatReader, limits, ranked } from '../chat-reader.mjs';
import { terminal } from '../catalog.mjs';
import { InputError } from '../engine.mjs';
import { savedRecords } from '../sync/records.mjs';
import { buildThreads, transcript } from '../sync/threads.mjs';
import { runningEndpoint } from './local-services.mjs';
import { primaryId } from './catalog.mjs';

const chatPath = /^\/api\/conversations(?:\/(cli\/)?([\w-]+))?$/, waitMs = 6000;
const missing = () => { throw new InputError('This chat is not on that device.', 404); };
const settled = run => terminal.has(run.status) || run.status === 'queued' ? run : { ...run, status: 'interrupted' };

function savedProfile(folder) {
  const path = join(folder, 'workspace.sqlite');
  if (!existsSync(path)) return { state: { runs: [] }, records: [] };
  const db = new DatabaseSync(path, { readOnly: true });
  try { return { state: JSON.parse(db.prepare('SELECT body FROM workspace WHERE id=1').get()?.body ?? '{"runs":[]}'), records: savedRecords(db) }; } finally { db.close(); }
}
function savedThreads(records) {
  const threads = buildThreads(records), thread = id => { const found = threads.find(item => item.id === id || item.turnIds.includes(id)); return found ? { thread: found, turns: transcript(records, found) } : missing(); };
  return { threads: () => ({ threads }), thread };
}

// A closed profile is read from its file. Starting it for a search would start its workflows too.
function closedReader(folder, device) {
  const { state, records } = savedProfile(folder), live = { engine: { runs: state.runs.map(settled), store: { state } } };
  return new ChatReader({ live, device, terminals: { list: () => [], earlier: { list: async () => [] } }, sync: savedThreads(records) });
}

function runningReader({ port, token }) {
  const get = async path => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Basic ${Buffer.from(`desktop:${token}`).toString('base64')}` }, signal: AbortSignal.timeout(waitMs) }), body = await response.json();
    if (!response.ok) throw new InputError(body.error ?? 'That profile did not answer.', response.status);
    return body;
  };
  return { outline: query => get(`/api/conversations?${new URLSearchParams({ query })}`), told: (kind, id) => get(`/api/conversations/${kind === 'cli' ? 'cli/' : ''}${id}`) };
}

// The chats of every profile kept on this device, for the devices that may read here.
export class AllChats {
  constructor({ kept, folder, own, device, steer }) { Object.assign(this, { kept, folder, own, device, steer }); }

  answers(path) { return chatPath.test(path); }
  async answer(url) {
    const [, cli, id] = url.pathname.match(chatPath), query = (url.searchParams.get('query') ?? '').slice(0, 200);
    if (cli) return this.own().told('cli', id);
    return id ? this.told(id) : this.outline(query);
  }

  #reader({ id }) {
    if (id === primaryId) return this.own();
    const folder = this.folder(id), endpoint = runningEndpoint(folder);
    return endpoint ? runningReader(endpoint) : closedReader(folder, this.device);
  }
  // CLI sessions belong to the device, so this service knows all of them.
  async #sessions(query) { return (await this.own().outline(query, { chats: false })).found; }
  async outline(query) {
    const profiles = this.kept(), named = profiles.length > 1, missed = [];
    const chats = await Promise.all(profiles.map(async profile => {
      try { return (await this.#reader(profile).outline(query)).found.filter(({ kind }) => kind === 'chat').map(chat => ({ ...chat, ...(named && { profile: profile.name }) })); } catch { missed.push(profile.name); return []; }
    }));
    return { found: ranked([...chats.flat(), ...await this.#sessions(query)], query).slice(0, limits.offered), ...(missed.length && { missed }) };
  }

  // A profile that only keeps a copy of a chat comes after the one that runs it.
  async #find(id) {
    const profiles = this.kept();
    let problem, copy;
    for (const profile of profiles) {
      try {
        const found = { profile, chat: await this.#reader(profile).told('chat', id), named: profiles.length > 1 };
        if (found.chat.state) return found;
        copy ??= found;
      } catch (error) { if (error.status !== 404) problem ??= error; }
    }
    if (copy) return copy;
    throw problem ?? new InputError('This chat is not on that device.', 404);
  }
  async told(id) { const { profile, chat, named } = await this.#find(id); return { ...chat, ...(named && { profile: profile.name }) }; }
  // Goes to the profile that has the chat, which is started for it if it is closed.
  async change(url, input) {
    const [, cli, id] = url.pathname.match(chatPath), profile = !cli && id && await this.holder(id);
    if (!profile) throw new InputError('This chat is not on that device.', 409);
    return this.steer(profile, id, input);
  }
  async holder(id) { return this.#find(id).then(({ profile }) => profile.id, () => null); }
}
