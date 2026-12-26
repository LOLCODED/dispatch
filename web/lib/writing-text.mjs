const bareMark = /^[ \t]*(?:[-=+*#>]+|\d+[.)])$/, fenceLine = /^[ \t]*(?:`{3,}|~{3,})/gm;
const isOdd = (text, mark) => text.split(mark).length % 2 === 0;

export const wholeWords = (reached, target) => /^\s/.test(target.slice(reached.length)) ? reached : reached.replace(/\S+$/, '');

function closeMark(text, mark) {
  const written = text.trimEnd();
  return written.endsWith(mark) ? written.slice(0, -mark.length).trimEnd() : written + mark;
}

const isTableStart = block => block.startsWith('|') && block.split('\n').length < 3;

// Markdown reads the same half-written line differently from one word to the next, so this holds back a mark or table that is
// not clear yet and closes bold and code that are still open.
export function readableSoFar(text) {
  if ((text.match(fenceLine)?.length ?? 0) % 2) return text;
  const block = text.lastIndexOf('\n\n') + 1;
  if (isTableStart(text.slice(block).trimStart())) return text.slice(0, block).trimEnd();
  const start = text.lastIndexOf('\n') + 1, line = text.slice(start);
  if (bareMark.test(line.trimEnd())) return text.slice(0, start).trimEnd();
  if (isOdd(line, '`')) return closeMark(text, '`');
  return isOdd(line.replace(/`[^`]*`/g, ''), '**') ? closeMark(text, '**') : text;
}
