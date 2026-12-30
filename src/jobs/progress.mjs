import { isItem, itemsIn } from './items.mjs';

const marker = /^@progress\s+(\d{1,12})\s*\/\s*(\d{1,12})(?:\s+(.{1,120}))?$/, percent = /(?:^|\s)(\d{1,3})(?:\.\d+)?%(?=\s|$)/;
const escapes = /\u001b\[[0-9;?]*[A-Za-z]/g;
// Programs redraw one line with a carriage return, so only the last state of a line is what it says.
const linesOf = text => String(text).replace(escapes, '').split('\n').map(line => line.trimEnd().split('\r').at(-1).trim()).filter(Boolean);

const counted = ([, done, total, text]) => Number(total) > 0 && Number(done) <= Number(total) ? { done: Number(done), total: Number(total), ...(text && { text: text.trim() }) } : null;

export const latestItems = (text, most) => itemsIn(linesOf(text), most);
const said = line => !marker.test(line) && !isItem(line);

// How far a job is: what its command says with "@progress 21/24", or else a percentage on its last line.
export function progressIn(text) {
  const lines = linesOf(text), told = lines.map(line => marker.exec(line)).findLast(Boolean);
  if (told) return counted(told);
  const [, value] = percent.exec(lines.at(-1) ?? '') ?? [];
  return value !== undefined && Number(value) <= 100 ? { done: Number(value), total: 100, percent: true } : null;
}
export const lastLine = text => linesOf(text).findLast(said)?.slice(0, 200) ?? '';
export const readable = text => String(text).replace(escapes, '').split('\n').map(line => line.trimEnd().split('\r').at(-1)).filter(line => said(line.trim())).join('\n').trim();

// Whole minutes, because a number that changes every second says no more and redraws the screen each time.
export function minutesLeft({ progress, startedAt }, now = Date.now()) {
  if (!progress?.done || progress.done >= progress.total) return null;
  return Math.max(1, Math.round((now - Date.parse(startedAt)) * (progress.total - progress.done) / progress.done / 60_000));
}
