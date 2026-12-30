const known = 'PROOF|REMAINING|YOURS|COMMIT|BLOCKED|ANSWERED|PLAN';
const lead = '[ \\t>*_`#]*(?:(?:[-•+]|\\d{1,2}[.)])[ \\t]+[*_`]*)?', tail = '([*_`]*[ \\t]*:[*_`]*|[*_`]*[ \\t]*$|(?=[ \\t=–—-]*\\{))';
const knownLine = new RegExp(`^${lead}DISPATCH_(${known})${tail}`), unknownLine = new RegExp(`^[ \\t>#]*(?:\\*\\*|__)?DISPATCH_([A-Z][A-Z0-9_]*?)${tail}`);
const withinLine = /DISPATCH_(?:(?:PROOF|REMAINING|YOURS|COMMIT)[*_`]*[ \t]*:|PROOF[ \t=–—-]*\{)/g;
const mentioned = /^[^`A-Za-z]*`DISPATCH_[A-Z0-9_]+:?`[ \t]+[^\s{]/;
const fence = /^\s*(`{3,}|~{3,})/;
const notesHeading = /^[*_#\s]*notes for next time\b/i;
const emptyNotes = /(?:^|\n)[*_# \t]*notes for next time\b[*_: \t]*\n?\s*(?:[-*•][ \t]+)?(?:none|nothing|n\/a)?[ \t.]*$/i;
const listItem = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/;
const forOperator = /^[*_]*(?:you|operator|owner)[*_]*\s*:[*_]*\s*/i;
const nothingLeft = /^[\s*_`([]*(?:none|nothing|n\/?a|-)[\s*_`.)\]]*$/i;
const limits = { items: 12, item: 500, value: 600, proof: 20_000, proofs: 50 };
const passedWords = new Set(['pass', 'passed', 'ok', 'success']), failedWords = new Set(['fail', 'failed', 'error']);
const partialMarker = 'DISPATCH_', shortestPartial = 4;

const clip = (text, limit) => text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function words(value) {
  if (Array.isArray(value)) return value.map(words).join(', ');
  if (isRecord(value)) return Object.entries(value).map(([key, item]) => `${key}: ${words(item)}`).join(', ');
  return value === null || value === undefined ? '' : String(value).trim();
}

const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);
function verdictOf({ passed, status, result, expected, observed }) {
  const said = typeof passed === 'boolean' ? passed ? 'passed' : 'failed' : String(status ?? result ?? '').trim().toLowerCase();
  if (failedWords.has(said)) return 'failed';
  if (!words(observed)) return 'unproven';
  if (passedWords.has(said) || same(expected, observed)) return 'passed';
  return typeof expected === 'string' || typeof observed === 'string' || expected === undefined ? 'reported' : 'failed';
}

function proofOf(source) {
  let record;
  try { record = JSON.parse(source); } catch { return { result: 'unreadable' }; }
  if (!isRecord(record) || !words(record.scenario)) return { result: 'unreadable' };
  const text = key => clip(words(record[key]), limits.value);
  return { result: verdictOf(record), scope: ['change', 'regression'].includes(record.scope) ? record.scope : null, scenario: text('scenario'), input: text('input'), expected: text('expected'), observed: text('observed') };
}

function objectEnd(text, from) {
  let depth = 0, quoted = false;
  for (let index = from; index < text.length && index - from < limits.proof; index++) {
    const character = text[index];
    if (quoted) { if (character === '\\') index++; else if (character === '"') quoted = false; }
    else if (character === '"') quoted = true;
    else if (character === '{') depth++;
    else if (character === '}' && --depth === 0) return index + 1;
  }
  return -1;
}

function controlLine(line) {
  const match = knownLine.exec(line) ?? unknownLine.exec(line);
  if (!match || mentioned.test(line)) return null;
  return { name: match[1], rest: line.slice(match[0].length).trim() };
}

// The place inside a sentence where a control line begins, unless the sentence only quotes it as code.
function splitAt(line) {
  for (const { index } of line.matchAll(withinLine)) if ((line.slice(0, index).match(/`/g)?.length ?? 0) % 2 === 0) return index;
  return -1;
}

const trailing = text => text.replace(/[ \t*_`]+$/, '');
const startsNewPart = line => notesHeading.test(line) || Boolean(controlLine(line));
// A paragraph after a bulleted list is prose again.
const afterList = (taken, line) => /^\S/.test(line) && !listItem.test(line) && !taken.at(-1).trim() && taken.some(item => listItem.test(item));

class Reader {
  constructor(text, streaming) {
    this.lines = String(text ?? '').split('\n');
    this.streaming = streaming;
    this.fenced = null;
    this.message = { prose: '', proofs: [], remaining: [], yours: [], question: null, commits: [], markers: new Set() };
    this.prose = [];
  }

  read() {
    if (this.streaming) this.dropPartialMarker();
    while (this.lines.length) this.next(this.lines.shift());
    const { message } = this;
    message.prose = this.prose.join('\n').replace(/\n{3,}/g, '\n\n').replace(emptyNotes, '').trim();
    message.proofs = message.proofs.slice(0, limits.proofs);
    // An agent that marks a line as the operator's says so itself, whichever list it used.
    message.yours = [...message.yours, ...message.remaining.filter(item => forOperator.test(item))].map(item => item.replace(forOperator, '')).slice(0, limits.items);
    message.remaining = message.remaining.filter(item => !forOperator.test(item)).slice(0, limits.items);
    return message;
  }

  dropPartialMarker() {
    const last = this.lines.at(-1).replace(/^[ \t>*_`#-]+/, '');
    if (last.length >= shortestPartial && (partialMarker.startsWith(last) || /^DISPATCH_[A-Z0-9_]*$/.test(last))) this.lines.pop();
  }

  insideFence(line) {
    const mark = fence.exec(line)?.[1];
    if (!this.fenced) { this.fenced = mark ?? null; return Boolean(mark); }
    if (mark && mark[0] === this.fenced[0] && mark.length >= this.fenced.length && !line.trim().slice(mark.length)) this.fenced = null;
    return true;
  }

  next(line) {
    if (this.insideFence(line)) { this.prose.push(line); return; }
    const control = controlLine(line);
    if (control) this.take(control);
    else this.prose.push(this.upToControl(line));
  }

  // Keeps the start of a line and puts back a control line that begins further on.
  upToControl(line) {
    const split = splitAt(line);
    if (split < 0) return line;
    this.lines.unshift(line.slice(split));
    return trailing(line.slice(0, split));
  }

  take({ name, rest: whole }) {
    const { message } = this, rest = name === 'PROOF' ? whole : this.upToControl(whole);
    message.markers.add(name);
    if (name === 'PROOF') this.takeProof(rest);
    if (name === 'COMMIT') message.commits.push(trailing(rest));
    if (name === 'REMAINING') message.remaining.push(...this.items(rest));
    if (name === 'YOURS') message.yours.push(...this.items(rest));
    if (name === 'BLOCKED') message.question = this.part(rest).join('\n').trim();
  }

  items(first) { return this.part(first, afterList).map(item => item.replace(listItem, '').trim()).filter(item => item && !nothingLeft.test(item)).map(item => item.slice(0, limits.item)); }

  // Everything up to the next control line or the notes at the end.
  part(first, ends = () => false) {
    const taken = [first];
    while (this.lines.length && !startsNewPart(this.lines[0]) && !ends(taken, this.lines[0])) taken.push(this.upToControl(this.lines.shift()));
    return taken;
  }

  takeProof(rest) {
    const text = [rest, ...this.lines].join('\n'), start = /^[\s*_`=–—-]*(?:json\s*)?\{/i.exec(text), whole = trailing(rest).endsWith('}');
    const end = start ? objectEnd(text, start[0].length - 1) : -1;
    if (end > 0 && !(whole && end > rest.length)) return this.keepProof(text.slice(start[0].length - 1, end), text.slice(end));
    if (this.streaming && start && !whole) { this.lines = []; return; }
    if (this.streaming && !text.trim()) return;
    this.message.proofs.push({ result: 'unreadable' });
    if (start && !whole) while (this.lines.length && this.lines[0].trim() && !startsNewPart(this.lines[0])) this.lines.shift();
  }
  keepProof(source, after) {
    this.message.proofs.push(proofOf(source));
    this.lines = after.replace(/^[ \t*_`]*(?:\n[ \t]*`{3,}[ \t]*(?=\n|$))?/, '').replace(/^\n/, '').split('\n');
  }
}

// The one place that tells an agent's words from the lines it prints for dispatch. Everything that shows, copies, sends or
// shortens an agent message reads it here, so such a line can never reach a person as raw text. Fenced code stays as written.
export const readMessage = (text, { streaming = false } = {}) => new Reader(text, streaming).read();

export function plainMessage(text) {
  const { prose, question } = readMessage(text);
  return [prose, question].filter(Boolean).join('\n\n');
}

const sentences = text => text.replace(/\s+/g, ' ').split(/(?<=[.!?][*_]*)\s+/);

// The question a report ends on, before its notes. Somebody is waiting for that answer, whatever else the report lists.
export function closingQuestion(text) {
  const lines = readMessage(text).prose.split('\n'), notes = lines.findIndex(line => notesHeading.test(line));
  const last = (notes < 0 ? lines : lines.slice(0, notes)).join('\n').trim().split(/\n\s*\n/).at(-1);
  if (fence.test(last)) return null;
  const asked = sentences(last).findLast(sentence => /\?[*_"')\]]*$/.test(sentence));
  return asked ? clip(asked.replace(/\*\*|__/g, '').replace(listItem, '').trim(), limits.item) : null;
}

// For finding a message again: its words and those of its results, without how they were written down.
export function searchableMessage(text) {
  const { prose, question, remaining, yours, proofs } = readMessage(text);
  return [prose, question, ...remaining, ...yours, ...proofs.flatMap(({ scenario, observed }) => [scenario, observed])].filter(Boolean).join('\n');
}

export const firstLines = (text, limit) => text.length <= limit ? text : text.slice(0, Math.max(text.lastIndexOf('\n', limit), 0)) || text.slice(0, limit);
export function lastLines(text, limit) {
  if (text.length <= limit) return text;
  const kept = text.slice(-limit), cut = kept.indexOf('\n');
  return cut < 0 ? '' : kept.slice(cut + 1);
}
