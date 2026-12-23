import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError } from '../engine.mjs';
import { connectorApi } from './api.mjs';
import { describeConnector, validateConnector } from './contract.mjs';

async function manifest(folder) {
  try { return JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw new Error(`${join(folder, 'package.json')} is not valid JSON.`); }
}

export async function connectorEntry(folder) {
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw new Error('Give the absolute path of the connector folder.');
  const root = resolve(folder), relative = (await manifest(root)).dispatch?.connector ?? './index.mjs';
  if (typeof relative !== 'string') throw new Error('package.json dispatch.connector must be a path.');
  const entry = resolve(root, relative);
  if (!entry.startsWith(root + sep)) throw new Error('The connector entry must be inside its folder.');
  if (!(await stat(entry).catch(() => null))?.isFile()) throw new Error(`No connector entry at ${entry}.`);
  return entry;
}

export async function loadConnector(folder, { api = connectorApi(), importModule = url => import(url) } = {}) {
  const entry = await connectorEntry(folder), module = await importModule(pathToFileURL(entry).href);
  if (typeof module.default !== 'function') throw new Error(`${entry} must export a default createConnector(dispatch) function.`);
  return validateConnector(await module.default(api));
}

// Third-party connectors run in this process with the operator's permissions; they load only from folders the operator added.
export class ConnectorPlugins {
  constructor(store, registry, { load = loadConnector } = {}) {
    this.store = store; this.registry = registry; this.load = load; this.failures = new Map(); this.loaded = new Map();
    store.state.connectorPlugins ??= [];
  }
  // In the desktop app a folder belongs to the device, so each of its profiles has it.
  get entries() { return (this.device ? this.device.data.connectorPlugins : this.store.state.connectorPlugins) ?? []; }
  save(entries) {
    if (this.device) { this.device.update({ connectorPlugins: entries }); return; }
    this.store.state.connectorPlugins = entries; this.store.save();
  }
  // Folders one profile added before they belonged to the device. The profile's list goes once a later read finds them there.
  carryOver() {
    const own = this.store.state.connectorPlugins;
    if (!this.device || !own.length) return;
    const entries = this.entries, missing = own.filter(item => !entries.some(({ path, id }) => path === item.path || (id && id === item.id)));
    if (missing.length) this.save([...entries, ...missing]);
    else { this.store.state.connectorPlugins = []; this.store.save(); }
  }
  async loadBuiltIn(folders) {
    for (const folder of folders) {
      try { this.registry.add(await this.load(folder), { builtIn: true }); }
      catch (error) { this.failures.set(folder, error.message); }
    }
  }
  // Another profile on this device may have added or removed a folder since the last look.
  loadAll() { return this.loading ??= this.follow().finally(() => { this.loading = null; }); }
  async follow() {
    this.carryOver();
    const { entries } = this;
    for (const path of this.loaded.keys()) if (!entries.some(entry => entry.path === path)) this.unload(path);
    for (const { path } of entries) if (!this.loaded.has(path)) await this.tryLoad(path);
    const named = this.entries.map(entry => ({ ...entry, ...(this.loaded.get(entry.path) && { id: this.loaded.get(entry.path) }) }));
    if (named.some((entry, index) => entry.id !== this.entries[index]?.id)) this.save(named);
  }
  async tryLoad(path) {
    try { this.loaded.set(path, this.registry.add(await this.load(path)).id); }
    catch (error) { this.loaded.set(path, null); this.failures.set(path, error.message); }
  }
  unload(path) {
    if (this.loaded.get(path)) this.registry.remove(this.loaded.get(path));
    this.loaded.delete(path); this.failures.delete(path);
  }
  builtInFailures() { return [...this.failures].filter(([path]) => !this.entries.some(entry => entry.path === path)).map(([path, error]) => ({ path, error })); }
  list() {
    return this.entries.map(entry => {
      const id = this.loaded.get(entry.path), connector = id ? this.registry.get(id) : null;
      return { path: entry.path, id: entry.id ?? null, name: connector?.name ?? null, loaded: Boolean(connector), error: this.failures.get(entry.path) ?? null, ...(connector ? { connector: describeConnector(connector) } : {}) };
    });
  }
  async add(path) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Give the absolute path of the connector folder.');
    const folder = resolve(path);
    if (this.entries.some(entry => entry.path === folder)) throw new Error(`${folder} is already added.`);
    const connector = this.registry.add(await this.load(folder));
    this.loaded.set(folder, connector.id);
    this.save([...this.entries, { path: folder, id: connector.id }]);
    return this.list().find(entry => entry.path === folder);
  }
  // Puts another version of a plugin in the place of the one that runs. The new one is loaded first, so a broken one changes nothing.
  async install(path, { replaces = null } = {}) {
    if (!replaces) return this.add(path);
    const connector = await this.load(path), before = this.entries.find(entry => entry.path === replaces)?.id;
    if (before && connector.id !== before) throw new InputError(`This version calls itself ${connector.id}, not ${before}, so it was not installed.`, 409);
    this.unload(replaces);
    this.registry.add(connector);
    this.loaded.set(path, connector.id);
    this.save(this.entries.map(entry => entry.path === replaces ? { path, id: connector.id } : entry));
  }
  remove(id) {
    const entry = this.entries.find(item => item.id === id || item.path === id);
    if (!entry) return null;
    this.unload(entry.path);
    if (this.device) this.store.state.connectorPlugins = this.store.state.connectorPlugins.filter(item => item.path !== entry.path);
    this.save(this.entries.filter(item => item.path !== entry.path));
    return { path: entry.path, id: entry.id ?? null };
  }
}
