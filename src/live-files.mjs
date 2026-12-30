import { createHash } from 'node:crypto';
import { copyFile, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { terminal } from './catalog.mjs';
import { InputError } from './engine.mjs';
import { lineChanges, paired } from './line-changes.mjs';
import { paragraphsIn, separatedIn, sheetsIn } from './office-text.mjs';
import { redact } from './redact.mjs';

const limits = { file: 20_000_000, lines: 2000 };
const inside = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const letters = index => index < 26 ? String.fromCharCode(65 + index) : letters(Math.floor(index / 26) - 1) + letters(index % 26);

function textOf(bytes) {
  const text = bytes.toString('utf8');
  if (text.slice(0, 8000).includes('\0')) throw new InputError('dispatch cannot show changes in this kind of file.');
  return text;
}
const readers = {
  '.xlsx': bytes => ({ sheets: sheetsIn(bytes) }), '.xlsm': bytes => ({ sheets: sheetsIn(bytes) }), '.docx': bytes => ({ lines: paragraphsIn(bytes) }),
  '.csv': bytes => { const text = textOf(bytes), [head] = text.split('\n', 1); return { sheets: separatedIn(text, head.split(';').length > head.split(',').length ? ';' : ',') }; },
  '.tsv': bytes => ({ sheets: separatedIn(textOf(bytes), '\t') }),
};
const read = (bytes, extension) => (readers[extension] ?? (all => ({ lines: textOf(all).split('\n') })))(bytes);

// The first column usually names the row, so it counts for more than the numbers after it.
const alike = (before, now) => before.reduce((sum, text, column) => sum + (text && text === now[column] ? column ? 1 : 3 : 0), 0);

function sheetChanges(before = { rows: [] }, now) {
  const key = row => row.cells.join('\u0000').replace(/\u0000+$/, ''), steps = paired(lineChanges(before.rows.map(key), now.rows.map(key)), (i, j) => alike(before.rows[i].cells, now.rows[j].cells));
  const rows = steps.map(step => {
    const old = before.rows[step.before], row = now.rows[step.now], width = Math.max(old?.cells.length ?? 0, row?.cells.length ?? 0);
    const cells = Array.from({ length: width }, (_, column) => { const text = redact((row ?? old).cells[column] ?? ''), was = redact(old?.cells[column] ?? ''); return { at: `${letters(column)}${(row ?? old).number}`, text, ...(step.type === 'changed' && was !== text && { was }) }; });
    return { type: step.type, number: (row ?? old).number, cells };
  });
  const changes = rows.reduce((sum, row) => sum + (row.type === 'changed' ? row.cells.filter(cell => cell.was !== undefined).length : row.type === 'same' ? 0 : 1), 0);
  return { name: now.name, cut: now.cut, columns: Array.from({ length: Math.max(1, ...rows.map(row => row.cells.length)) }, (_, column) => letters(column)), rows, changes };
}

function textChanges(before, now) {
  const steps = lineChanges(before, now), changes = paired(steps).filter(step => step.type !== 'same').length;
  return { cut: steps.length > limits.lines, changes, lines: steps.slice(0, limits.lines).map(({ type, before: old, now: line }) => ({ type, number: (line ?? old) + 1, text: redact(type === 'removed' ? before[old] : now[line]) })) };
}

export function fileChanges(beforeBytes, nowBytes, extension) {
  const before = read(beforeBytes, extension), now = read(nowBytes, extension);
  if (!now.sheets) return { kind: 'text', ...textChanges(before.lines, now.lines) };
  const named = (sheets, name) => sheets.find(sheet => sheet.name === name), gone = before.sheets.filter(sheet => !named(now.sheets, sheet.name));
  const sheets = [...now.sheets.map(sheet => sheetChanges(named(before.sheets, sheet.name), sheet)), ...gone.map(sheet => ({ ...sheetChanges(sheet, { ...sheet, rows: [] }), gone: true }))];
  return { kind: 'sheet', sheets, changes: sheets.reduce((sum, sheet) => sum + sheet.changes, 0) };
}

// Files the agent changes while the operator watches. The copy made when one is first shown is what it was before.
export class LiveFiles {
  constructor(live) { this.live = live; }

  async source(run, { path }) {
    if (typeof path !== 'string' || !path.trim()) throw new InputError('Give the path of the file you are about to change.');
    const real = await realpath(resolve(run.workspace ?? homedir(), path.trim().replace(/^~(?=\/)/, homedir()))).catch(() => null), info = real && await stat(real);
    if (!info || !info.isFile()) throw new InputError(`There is no file at ${path}. Make it first, then show it.`, 404);
    if (info.size > limits.file) throw new InputError(`${basename(real)} is larger than 20 MB.`);
    await this.#allow(run, real, path);
    const extension = extname(real).toLowerCase(), bytes = await readFile(real);
    read(bytes, extension);
    return { name: basename(real), extension: Object.hasOwn(readers, extension) && extension !== '.xlsm' ? extension : '.txt', size: info.size, path: real, live: { path: real, extension } };
  }
  // As far as the agent of this chat may read, without the hidden folders where programs keep their secrets.
  async #allow(run, real, path) {
    const access = this.live.runAccess(run), own = relative(await realpath(homedir()), real).split(sep);
    if (access === 'full' || access !== 'worktrees' && own.every(part => !part.startsWith('.'))) return;
    const folders = await Promise.all([run.workspace, ...(run.linked ?? []).map(member => member.workspace)].filter(Boolean).map(folder => realpath(folder).catch(() => null)));
    if (!folders.some(folder => folder && inside(folder, real))) throw new InputError(`${path} is outside this chat’s folder, so it cannot be shown.`, 403);
  }
  known(run, path) { return (run.artifacts ?? []).find(artifact => artifact.live?.path === path); }

  #find(runId, id) {
    const run = this.live.engine.get(runId), artifact = run.artifacts?.find(item => item.id === id && item.live);
    if (!artifact) throw new InputError('This file is no longer followed.', 404);
    const kept = join(this.live.browserEvidence.directory(run), id);
    return { artifact, before: kept + artifact.extension, after: `${kept}.after` };
  }
  async #now({ live: { path } }) {
    const real = await realpath(path).catch(() => null), info = real === path && await stat(real);
    if (!info || !info.isFile()) return null;
    if (info.size > limits.file) throw new InputError('This file has become larger than 20 MB.');
    return { bytes: await readFile(path), changedAt: info.mtime.toISOString() };
  }

  async view(runId, id) {
    const { artifact, before, after } = this.#find(runId, id), now = await this.#now(artifact), head = { name: artifact.name, working: this.#working(runId) };
    if (!now) return { ...head, gone: true, changes: 0 };
    const original = await readFile(before);
    return { ...head, changedAt: now.changedAt, undone: existsSync(after) && hash(original) === hash(now.bytes), ...fileChanges(original, now.bytes, artifact.live.extension) };
  }

  // Undo keeps what it takes away, so it can be put back.
  async act(runId, id, action) {
    const { artifact, before, after } = this.#find(runId, id), { path } = artifact.live;
    if (this.#working(runId)) throw new InputError('The agent is still working. Undo once it is done.', 409);
    const now = await this.#now(artifact);
    if (!now) throw new InputError('This file is no longer there.', 404);
    const original = await readFile(before), untouched = hash(original) === hash(now.bytes);
    if (action === 'undo') {
      if (untouched) throw new InputError('Nothing has changed.', 409);
      await copyFile(path, after); await writeFile(path, original);
    } else if (action === 'redo') {
      if (!untouched || !existsSync(after)) throw new InputError('The file changed since then, so the changes cannot be put back.', 409);
      await writeFile(path, await readFile(after));
    } else throw new InputError('Choose undo or redo.');
    return this.view(runId, id);
  }
  #working(runId) { return this.live.engine.runs.some(run => !terminal.has(run.status) && this.#sameChat(run, runId)); }
  #sameChat(run, id) {
    for (let current = run; current; current = this.live.engine.runs.find(item => item.id === current.previousRunId)) if (current.id === id) return true;
    return false;
  }
}
