import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { contextFileTypes } from './context-files.mjs';
import { InputError } from './engine.mjs';
import { LiveFiles } from './live-files.mjs';
import { redact } from './redact.mjs';
import { checkPage, PageRefused } from './page-check.mjs';
import { savePage } from './page-export.mjs';
import { ToolPanels } from './tool-panels.mjs';
import { pageGuide } from './shown-page.mjs';

const media = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};
const packed = { ...media, '.svg': 'image/svg+xml', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.glb': 'model/gltf-binary' };
export const shownTypes = { ...media, '.html': 'text/html', '.md': 'text/markdown', '.txt': 'text/plain' };
const limits = { items: 6, kept: 200, keptBytes: 1_000_000_000, file: 200_000_000, page: 2_000_000, packed: 40_000_000, code: 20_000, document: 500_000, lines: 200, caption: 200 };
const inside = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
const shownIn = run => (run.artifacts ?? []).filter(artifact => artifact.source === 'shown');
const captionOf = value => typeof value === 'string' ? redact(value.trim().slice(0, limits.caption)) : '';

export const showItemSchema = { type: 'object', properties: {
  path: { type: 'string', maxLength: 1000, description: 'Picture, GIF, video, sound, .html page, .md document or source file.' },
  html: { type: 'string', description: 'A small page given directly, instead of path.' },
  markdown: { type: 'string', description: 'A document given directly. The caption names it.' },
  lines: { type: 'string', pattern: '^\\d+(-\\d+)?$', description: 'For source, e.g. 10-40.' },
  caption: { type: 'string', maxLength: limits.caption },
}, additionalProperties: false };

const followedItemSchema = { ...showItemSchema, properties: { ...showItemSchema.properties, live: { type: 'boolean', description: 'With path: a .xlsx, .csv, .docx or text file you are about to change. They watch it change and can undo.' } } };

export const showTool = {
  name: 'dispatch_show', kind: 'show', description: 'Show the operator something in the chat instead of describing it or naming a file: a picture, GIF, video, sound, lines of code, a document (.md), or a page you made in HTML (comparison, diagram, prototype, playable demo). They cannot open file paths. Call with guide: true before your first page, and with preview: true to see a page yourself before they do. Show a spreadsheet or document with live: true before you change it. With save and the title of a page already in this chat, you get it as one HTML file to publish or send.',
  inputSchema: { type: 'object', properties: { items: { type: 'array', minItems: 1, maxItems: limits.items, items: followedItemSchema }, guide: { type: 'boolean' }, preview: { type: 'boolean' }, save: { type: 'string', maxLength: limits.caption } }, additionalProperties: false },
};

const localReference = /(\b(?:src|href|poster)\s*=\s*)(["'])([^"'#?:]+)(?:[?#][^"']*)?\2|(\burl\(\s*)(["']?)([^"')#?:]+)(?:[?#][^"')]*)?\5\s*\)/gi;

// Packs the files a page names into it, so it stays whole after the workspace is gone and needs nothing from the network.
export async function packPage(html, folder) {
  if (!folder) return html;
  const root = await realpath(folder), found = new Map();
  let total = 0;
  for (const match of html.matchAll(localReference)) {
    const name = (match[3] ?? match[6]).trim(), type = packed[extname(name).toLowerCase()];
    if (!type || found.has(name)) continue;
    const path = await realpath(resolve(root, decodeURI(name))).catch(() => null);
    if (!path || !inside(root, path)) throw new InputError(`The page names ${name}, which is not next to it.`);
    total += (await stat(path)).size;
    if (total > limits.packed) throw new InputError('The files this page uses are larger than 40 MB together. Make them smaller.');
    found.set(name, `data:${type};base64,${(await readFile(path)).toString('base64')}`);
  }
  return html.replace(localReference, (all, attribute, quote, name, open, urlQuote, file) => {
    const data = found.get((name ?? file).trim());
    return !data ? all : attribute ? `${attribute}${quote}${data}${quote}` : `${open}${urlQuote}${data}${urlQuote})`;
  });
}

function pickLines(text, wanted) {
  const all = text.split('\n'), [first, last = first] = wanted ? wanted.split('-').map(Number) : [1, all.length];
  if (!(first >= 1 && last >= first && first <= all.length)) throw new InputError(`Choose lines between 1 and ${all.length}.`);
  const kept = all.slice(first - 1, Math.min(last, first - 1 + limits.lines));
  return { text: redact(kept.join('\n')).slice(0, limits.code), first };
}

const mentioned = /(?:^|[\s`'"(:])((?:~|\.{0,2})\/?[\w.@~+-][\w./@~+-]*\.(?:png|jpe?g|gif|webp|mp4|webm|html))(?=$|[\s`'"),.;:?!])/gi;
const filesIn = text => [...new Set([...String(text).matchAll(mentioned)].map(match => match[1]))].slice(0, 4);

// Keeps a copy of what the agent wants the operator to see. The file's content never goes back to the agent, so this widens nothing it may read.
const facts = ({ id, name, extension, mimeType, size, source, caption, first, capturedAt, guide, live, panel }) => ({ id, name, extension, mimeType, size, source, capturedAt, ...(caption && { caption }), ...(first && { first }), ...(guide && { guide }), ...(live && { live: true }), ...(panel && { panel }) });
// What another device needs to draw the things a run showed. The files themselves stay here until someone looks.
export const shownFiles = (run, also = []) => (run.artifacts ?? []).filter(artifact => artifact.source === 'shown' || also.includes(artifact.id)).slice(-40).map(facts);

const fingerprint = text => createHash('sha256').update(text).digest('hex');
const listed = show => (Array.isArray(show) ? show : []).slice(0, limits.items);

function itemsIn({ show, options = [], question }) {
  const items = [...listed(show), ...options.filter(option => option.show).map(option => ({ path: option.show }))];
  return items.length ? items : filesIn(question).map(path => ({ path }));
}

export class Shown {
  constructor(live, { check = checkPage } = {}) { this.live = live; this.files = new LiveFiles(live); this.panels = new ToolPanels(this); this.check = check; this.refusals = new WeakMap(); this.seen = new WeakMap(); }

  // The agent looks at each version of a page before the operator does, and one with something hidden or broken goes back to it.
  // All pages of a call are judged together, before any is shown, and twice in a row at most, so a chat never gets stuck.
  async judge(run, items) {
    const refused = this.refusals.get(run) ?? 0, faults = [];
    if (refused < 2) for (const text of await this.pagesIn(run, items)) {
      const seen = this.hasSeen(run, text), result = await this.look(run, text);
      if (result.problems.length || result.pictures.length && !seen) faults.push(result);
    }
    if (!faults.length) { this.refusals.delete(run); return; }
    this.refusals.set(run, refused + 1);
    throw new PageRefused(faults);
  }

  hasSeen(run, text) { return this.seen.get(run)?.has(fingerprint(text)) ?? false; }

  async look(run, text) {
    const result = await this.check(text);
    this.seen.set(run, (this.seen.get(run) ?? new Set()).add(fingerprint(text)));
    return result;
  }

  // A page that cannot be read is left out here: showing it gives the reason.
  async pagesIn(run, items) {
    const sources = await Promise.all(items.map(item => this.source(run, item).catch(() => null)));
    return [...new Set(sources.filter(source => source?.extension === '.html').map(source => source.text))];
  }

  async source(run, item) { return item?.live === true ? this.files.source(run, item) : typeof item?.html === 'string' ? this.page(item.html) : typeof item?.markdown === 'string' ? this.document(item.markdown, `${captionOf(item.caption) || 'Document'}.md`) : this.file(run, item ?? {}); }

  async preview(run, items) {
    const content = [];
    for (const item of items) {
      const { extension, text } = await this.source(run, item);
      if (extension !== '.html') throw new InputError('Only pages have a preview.');
      const { checked, problems, pictures } = await this.look(run, text);
      content.push({ type: 'text', text: !checked ? 'This device has no browser to look at the page with.' : `Only you see this: the page in a chat and on a phone. ${problems.length ? `Fix:\n- ${problems.join('\n- ')}` : 'dispatch found nothing hidden or broken.'} Look at it as the operator will: is the main thing first, does every piece read well, is anything crowded?` }, ...pictures);
    }
    return { content };
  }

  async call(run, { items, guide, preview, save }) {
    if (guide === true) return pageGuide;
    if (typeof save === 'string') return savePage(this.live, run, save);
    if (!Array.isArray(items) || !items.length || items.length > limits.items) throw new InputError(`Give 1 to ${limits.items} items to show.`);
    if (preview === true) return this.preview(run, items);
    await this.judge(run, items);
    return this.showAll(run, items);
  }

  // Also what a connector uses: its page is not the agent's to improve.
  async showAll(run, items) {
    const kept = [];
    for (const item of items) kept.push(await this.keep(run, item));
    const followed = kept.filter(item => item.live).map(item => item.name);
    return `Shown to the operator: ${kept.map(item => item.name).join(', ')}.${followed.length ? ` They now watch ${followed.join(', ')} change: keep saving it at the same path, step by step.` : ''}`;
  }

  // An unusable picture must not cost the operator the question, so it is told to the agent only when it asked for it by name.
  async questions(run, questions) {
    await this.judge(run, questions.flatMap(itemsIn));
    const result = [];
    for (const { show, ...question } of questions) {
      const shows = [], options = [];
      for (const item of listed(show)) shows.push((await this.keep(run, item, { asked: true })).id);
      for (const { show: path, ...option } of question.options ?? []) options.push(path ? { ...option, showId: (await this.keep(run, { path, caption: option.label.replace(/\s*\(recommended\)/i, '') }, { asked: true })).id } : option);
      const named = shows.length || options.some(option => option.showId) ? [] : filesIn(question.question);
      for (const path of named) { const kept = await this.keep(run, { path }, { asked: true }).catch(() => null); if (kept) shows.push(kept.id); }
      result.push({ ...question, ...(question.options && { options }), ...(shows.length && { shows }) });
    }
    return result;
  }

  async keep(run, item, { asked = false } = {}) {
    const caption = captionOf(item.caption), source = await this.source(run, item), followed = source.live && this.files.known(run, source.live.path);
    return followed || this.store(run, source, { ...(caption && { caption }), ...(asked && { asked }) });
  }

  async store(run, source, more = {}) {
    const kept = shownIn(run);
    if (kept.length >= limits.kept) throw new InputError('This chat already shows as many things as it can keep.', 409);
    if (kept.reduce((sum, artifact) => sum + artifact.size, 0) + source.size > limits.keptBytes) throw new InputError('This chat has no room for more files. Show something smaller.', 409);
    const id = randomUUID(), folder = this.live.browserEvidence.directory(run), path = join(folder, id + source.extension);
    await mkdir(folder, { recursive: true });
    if (source.path) await copyFile(source.path, path, constants.COPYFILE_EXCL); else await writeFile(path, source.text, { flag: 'wx', mode: 0o600 });
    const { name, extension, size, first, live } = source;
    const artifact = { id, name, extension, mimeType: shownTypes[extension] ?? contextFileTypes[extension], size, attempt: run.attempt ?? 1, revision: null, source: 'shown', check: 'Shown by the agent', capturedAt: new Date().toISOString(), ...(first && { first }), ...(live && { live }), ...more };
    run.artifacts ??= [];
    run.artifacts.push(artifact);
    this.live.engine.store.saveSoon();
    return artifact;
  }

  async page(html, folder = null, name = 'Page') {
    if (!html.trim() || html.length > limits.page) throw new InputError('A page needs some HTML, up to 2 MB before its files.');
    const text = await packPage(html, folder);
    return { name, extension: '.html', size: Buffer.byteLength(text), text };
  }

  async file(run, { path, lines }) {
    if (typeof path !== 'string' || !path.trim()) throw new InputError('Give a path or html for each item.');
    const wanted = resolve(run.workspace ?? homedir(), path.trim().replace(/^~(?=\/)/, homedir())), real = await realpath(wanted).catch(() => null), info = real && await stat(real);
    if (!info?.isFile()) throw new InputError(`There is no file at ${path}.`, 404);
    const extension = extname(real).toLowerCase(), name = basename(wanted);
    if (extension === '.html' && !lines) return this.page(info.size > limits.page ? '' : await readFile(real, 'utf8'), dirname(real), name);
    if (media[extension]) { if (info.size > limits.file) throw new InputError(`${name} is larger than 200 MB.`); return { name, extension, size: info.size, path: real }; }
    return this.code(run, real, { path, lines, size: info.size });
  }

  document(markdown, name) {
    if (!markdown.trim() || markdown.length > limits.document) throw new InputError('A document needs some text, up to 500 KB.');
    const text = redact(markdown);
    return { name, extension: '.md', size: Buffer.byteLength(text), text };
  }

  async code(run, real, { path, lines, size }) {
    const folders = await Promise.all([run.workspace, ...(run.linked ?? []).map(member => member.workspace)].filter(Boolean).map(folder => realpath(folder).catch(() => null)));
    const root = folders.find(folder => folder && inside(folder, real));
    if (!root) throw new InputError(`${path} is outside this chat’s folder, so its text cannot be shown.`, 403);
    const text = size > 2_000_000 ? '\0' : await readFile(real, 'utf8');
    if (text.includes('\0')) throw new InputError(`${path} is not something dispatch can show.`);
    if (extname(real).toLowerCase() === '.md' && !lines) return this.document(text, basename(real));
    const picked = pickLines(text, lines);
    return { name: relative(root, real), extension: '.txt', size: Buffer.byteLength(picked.text), ...picked };
  }
}
