import { inflateRawSync } from 'node:zlib';
import { InputError } from './engine.mjs';
import { readZipDirectory } from './zip.mjs';

const limits = { part: 50_000_000, sheets: 5, rows: 300, columns: 20, paragraphs: 2000 };
const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = text => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) => hex || number ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex ?? number, hex ? 16 : 10))) : named[name] ?? all);
const attribute = (tag, name) => { const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag); return found ? plain(found[1]) : undefined; };
const elements = (xml, name) => [...xml.matchAll(new RegExp(`<${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${name}>)`, 'g'))].map(([, tag = '', body = '']) => ({ tag, body }));
const textIn = (xml, name) => elements(xml, name).map(({ body }) => plain(body)).join('');

function partsOf(buffer) {
  let entries;
  try { entries = new Map(readZipDirectory(buffer).map(entry => [entry.name, entry])); } catch { throw new InputError('This file is not complete yet.', 409); }
  return name => {
    const entry = entries.get(name);
    if (!entry) return '';
    const start = entry.offset + 30 + buffer.readUInt16LE(entry.offset + 26) + buffer.readUInt16LE(entry.offset + 28), data = buffer.subarray(start);
    return (buffer.readUInt16LE(entry.offset + 8) ? inflateRawSync(data, { maxOutputLength: limits.part }) : data.subarray(0, entry.size)).toString('utf8');
  };
}

const builtInDates = new Set([14, 15, 16, 17, 22]), dayMs = 86_400_000;
const dated = code => /[yd]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));
function formatsOf(xml) {
  const custom = new Map(elements(xml, 'numFmt').map(({ tag }) => [Number(attribute(tag, 'numFmtId')), attribute(tag, 'formatCode') ?? '']));
  return elements(elements(xml, 'cellXfs')[0]?.body ?? '', 'xf').map(({ tag }) => {
    const id = Number(attribute(tag, 'numFmtId')), code = custom.get(id) ?? '';
    return builtInDates.has(id) || dated(code) ? 'date' : id === 9 || id === 10 || code.includes('%') ? 'percent' : 'number';
  });
}
function numberText(value, format) {
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  if (format === 'date') return new Date(Date.UTC(1899, 11, 30) + Math.round(number * dayMs)).toISOString().replace(/T00:00:00.000Z$/, '').replace('T', ' ').slice(0, 16);
  if (format === 'percent') return `${Number((number * 100).toFixed(2))}%`;
  return String(Number(number.toPrecision(12)));
}

function cellText({ tag, body }, strings, formats) {
  const type = attribute(tag, 't'), value = textIn(body, 'v');
  if (type === 's') return strings[Number(value)] ?? '';
  if (type === 'inlineStr') return textIn(body, 't');
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  if (!value) { const formula = textIn(body, 'f'); return formula ? `=${formula}` : ''; }
  return type ? value : numberText(value, formats[Number(attribute(tag, 's') ?? 0)]);
}
const columnOf = at => [...at.replace(/\d+/g, '')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

function rowsOf(xml, strings, formats) {
  const rows = [], all = elements(elements(xml, 'sheetData')[0]?.body ?? '', 'row');
  for (const [index, { tag, body }] of all.slice(0, limits.rows).entries()) {
    const cells = [];
    for (const [place, cell] of elements(body, 'c').entries()) { const at = attribute(cell.tag, 'r'), column = at ? columnOf(at) : place; if (column < limits.columns) cells[column] = cellText(cell, strings, formats); }
    rows.push({ number: Number(attribute(tag, 'r') ?? index + 1), cells: Array.from(cells, text => text ?? '') });
  }
  return { rows, cut: all.length > limits.rows };
}

export function sheetsIn(buffer) {
  const part = partsOf(buffer), book = part('xl/workbook.xml'), links = new Map(elements(part('xl/_rels/workbook.xml.rels'), 'Relationship').map(({ tag }) => [attribute(tag, 'Id'), attribute(tag, 'Target')]));
  const strings = elements(part('xl/sharedStrings.xml'), 'si').map(({ body }) => textIn(body.replace(/<rPh[\s\S]*?<\/rPh>/g, ''), 't')), formats = formatsOf(part('xl/styles.xml'));
  const sheets = elements(book, 'sheet').slice(0, limits.sheets).map(({ tag }) => {
    const target = links.get(attribute(tag, 'r:id')) ?? '';
    return { name: attribute(tag, 'name') ?? 'Sheet', ...rowsOf(part(target.startsWith('/') ? target.slice(1) : `xl/${target}`), strings, formats) };
  });
  if (!sheets.length) throw new InputError('This workbook has no sheets dispatch can read.');
  return sheets;
}

export function paragraphsIn(buffer) {
  const body = partsOf(buffer)('word/document.xml');
  if (!body) throw new InputError('This is not a document dispatch can read.');
  return elements(body, 'w:p').slice(0, limits.paragraphs).map(paragraph => plain([...paragraph.body.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br)\b[^>]*>/g)].map(([, text, gap]) => gap === 'tab' ? '\t' : gap ? ' ' : text).join('')));
}

export function separatedIn(text, separator) {
  const rows = [[]];
  let field = '', quoted = false;
  const end = () => { rows.at(-1).push(field); field = ''; };
  for (let index = 0; index < text.length && rows.length <= limits.rows + 1; index++) {
    const letter = text[index];
    if (quoted) { if (letter !== '"') field += letter; else if (text[index + 1] === '"') { field += '"'; index++; } else quoted = false; }
    else if (letter === '"' && !field) quoted = true;
    else if (letter === separator) end();
    else if (letter === '\n') { end(); rows.push([]); }
    else if (letter !== '\r') field += letter;
  }
  if (field || rows.at(-1).length) end();
  const full = rows.filter(row => row.length);
  return [{ name: '', rows: full.slice(0, limits.rows).map((cells, index) => ({ number: index + 1, cells: cells.slice(0, limits.columns) })), cut: full.length > limits.rows }];
}
