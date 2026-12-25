import { createReadStream, existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { InputError } from './engine.mjs';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const sessionPattern = new RegExp(`^${uuid}$`);
const taskFolder = new RegExp(`[\\\\/](live-workspaces|conversations)[\\\\/]${uuid}`);
const headBytes = 256 * 1024, headLimit = 4 * 1024 * 1024, tailBytes = 128 * 1024, readers = 16;
const nameLength = 160, messageLength = 12000, messageLimit = 400;

const textOf = content => typeof content === 'string' ? content
  : (Array.isArray(content) ? content : []).filter(part => ['text', 'input_text', 'output_text'].includes(part?.type)).map(part => part.text ?? '').join('\n');
// CLIs store their own context and slash commands as if the person had typed them.
const typed = text => !/^(<|# AGENTS\.md|Caveat:|\[Request interrupted|This session is being continued)/.test(text);

function message(you, content) {
  const text = textOf(content).trim();
  return text && (!you || typed(text)) ? { you, text } : null;
}

// Both formats belong to the CLIs and are not documented. A line that is not understood says nothing.
const formats = {
  claude(record) {
    const spoke = ['user', 'assistant'].includes(record.type) && !record.isMeta && !record.isSidechain;
    return { cwd: record.cwd, automated: record.entrypoint?.startsWith('sdk'), given: record.customTitle, title: record.aiTitle,
      message: spoke ? message(record.type === 'user', record.message?.content) : null };
  },
  codex({ type, payload }) {
    const spoke = payload?.type === 'message' && ['user', 'assistant'].includes(payload.role);
    return { ...(type === 'session_meta' && { cwd: payload?.cwd, began: payload?.timestamp, automated: payload?.originator === 'dispatch' || !['cli', 'vscode'].includes(payload?.source) }),
      message: spoke ? message(payload.role === 'user', payload.content) : null };
  },
};

function understood(cli, line) {
  try { return formats[cli](JSON.parse(line)); } catch { return {}; }
}

const known = object => Object.fromEntries(Object.entries(object).filter(([, value]) => typeof value === 'string' && value));

function digest(cli, lines) {
  const found = {};
  for (const line of lines) {
    const { message: said, automated, ...facts } = understood(cli, line);
    if (found.cwd) { delete facts.cwd; delete facts.began; }
    Object.assign(found, known(facts));
    if (automated !== undefined) found.automated ||= automated;
    if (said?.you) found.first ??= said.text;
  }
  return found;
}

async function part(file, start, length) {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, start);
  return buffer.subarray(0, bytesRead).toString('utf8');
}

// Sessions can be tens of megabytes. The start says where and what, the end has the newest title.
async function summary(cli, path, size) {
  const file = await open(path);
  try {
    let length = Math.min(headBytes, size), found;
    for (;; length = Math.min(length * 4, size, headLimit)) {
      const lines = (await part(file, 0, length)).split('\n');
      if (length < size) lines.pop();
      found = digest(cli, lines);
      if (found.automated || (found.cwd && found.first) || length >= Math.min(size, headLimit)) break;
    }
    if (cli === 'claude' && length < size && !found.automated) {
      const { given, title } = digest(cli, (await part(file, Math.max(0, size - tailBytes), tailBytes)).split('\n').slice(1));
      Object.assign(found, known({ given, title }));
    }
    return found;
  } finally { await file.close(); }
}

async function each(items, work) {
  const queue = [...items], results = [];
  await Promise.all(Array.from({ length: readers }, async () => {
    while (queue.length) results.push(await work(queue.shift()).catch(() => null));
  }));
  return results.filter(Boolean);
}

const list = (folder, options) => readdir(folder, { withFileTypes: true, ...options }).catch(() => []);

async function claudeFiles(root) {
  const folders = (await list(join(root, 'projects'))).filter(entry => entry.isDirectory());
  return (await Promise.all(folders.map(folder => list(join(root, 'projects', folder.name))))).flat();
}
const codexFiles = root => list(join(root, 'sessions'), { recursive: true });

async function codexNames(root) {
  const text = await readFile(join(root, 'session_index.jsonl'), 'utf8').catch(() => '');
  return new Map(text.split('\n').flatMap(line => {
    try { const { id, thread_name: name } = JSON.parse(line); return [[id, name]]; } catch { return []; }
  }));
}

const oneLine = text => text?.replace(/\s+/g, ' ').trim();
const short = text => text.length > nameLength ? `${text.slice(0, nameLength - 1).trimEnd()}…` : text;

// Codex names a session after its first words until it has a better name, and cuts them short.
const nameOf = ({ given, title, first }, indexed) => {
  const name = given ?? title ?? indexed;
  return oneLine(!name || oneLine(first)?.startsWith(name) ? first ?? name : name);
};

// What a person did in Claude Code and Codex on this device. Only the CLIs write these files; dispatch reads them when asked and keeps no copy.
export class CliSessions {
  cache = new Map();
  constructor({ projects = () => [], home = homedir(), env = process.env } = {}) {
    this.projects = projects;
    this.home = home;
    this.roots = { claude: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), codex: env.CODEX_HOME || join(home, '.codex') };
  }
  async #files() {
    const found = { claude: await claudeFiles(this.roots.claude), codex: await codexFiles(this.roots.codex) };
    return Object.entries(found).flatMap(([cli, entries]) => entries.flatMap(entry => {
      const id = entry.isFile() && entry.name.match(new RegExp(`(${uuid})\\.jsonl$`))?.[1];
      return id ? [{ cli, id, path: join(entry.parentPath, entry.name) }] : [];
    }));
  }
  async #read({ cli, id, path }) {
    const { size, mtimeMs } = await stat(path), stamp = `${size}:${mtimeMs}`, kept = this.cache.get(path);
    if (kept?.stamp === stamp) return kept;
    const entry = { stamp, cli, id, file: path, at: mtimeMs, ...await summary(cli, path, size) };
    this.cache.set(path, entry);
    return entry;
  }
  #folder(cwd) {
    const project = this.projects().filter(({ repositoryPath: path }) => path && (cwd === path || cwd.startsWith(path + sep)))
      .sort((left, right) => right.repositoryPath.length - left.repositoryPath.length)[0];
    return { projectId: project?.id, where: project?.name ?? (cwd === this.home ? 'Home folder' : basename(cwd)), gone: !existsSync(cwd),
      path: cwd === this.home || cwd.startsWith(this.home + sep) ? `~${cwd.slice(this.home.length)}` : cwd };
  }
  async #own() {
    const files = await this.#files(), names = await codexNames(this.roots.codex), paths = new Set(files.map(file => file.path));
    for (const path of this.cache.keys()) if (!paths.has(path)) this.cache.delete(path);
    const entries = await each(files, file => this.#read(file));
    return entries.filter(entry => entry.cwd && !entry.automated && !taskFolder.test(entry.cwd))
      .map(entry => ({ ...entry, name: nameOf(entry, names.get(entry.id)) }))
      .filter(entry => entry.name).sort((left, right) => right.at - left.at);
  }
  async list() {
    return (await this.#own()).map(({ id, cli, name, cwd, at }) => ({ id, cli, name: short(name), at: new Date(at).toISOString(), ...this.#folder(cwd) }));
  }
  // Codex picks the id of a new session itself. Only a session that can be no other one counts.
  async begun(cli, cwd, since, taken) {
    const fresh = (await this.#own()).filter(entry => entry.cli === cli && entry.cwd === cwd && Date.parse(entry.began) >= since && !taken.includes(entry.id));
    return fresh.length === 1 ? fresh[0].id : undefined;
  }
  async find(id) {
    const session = sessionPattern.test(id) && (await this.#own()).find(entry => entry.id === id);
    if (!session) throw new InputError('This session is no longer on this device.', 404);
    return session;
  }
  // Between two of the person's messages, only the last thing the CLI said is its answer.
  async read(id) {
    const { cli, file } = await this.find(id), messages = [];
    for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
      const { message: said } = understood(cli, line);
      if (!said) continue;
      if (!said.you && messages.at(-1)?.you === false) messages.pop();
      messages.push({ ...said, text: said.text.slice(0, messageLength) });
    }
    return { messages: messages.slice(-messageLimit), hidden: Math.max(0, messages.length - messageLimit), asked: messages.filter(({ you }) => you).length };
  }
}
