// Every piece of a line is placed on its own, so the browser would copy each one as a line. This puts the lines back together.
export function joinPieces(pieces) {
  const lines = new Map();
  for (const { row, col, text } of pieces) lines.set(row, [...lines.get(row) ?? [], { col, text }]);
  const rows = [...lines.keys()].sort((a, b) => a - b), first = rows[0];
  if (!rows.length) return '';
  return Array.from({ length: rows.at(-1) - first + 1 }, (_, index) => {
    const parts = (lines.get(first + index) ?? []).sort((a, b) => a.col - b.col), start = index ? 0 : parts[0].col;
    return parts.reduce((line, { col, text }) => line.padEnd(col - start) + text, '').trimEnd();
  }).join('\n');
}

export function selectedText(root, selection = getSelection()) {
  if (!root || !selection.rangeCount || selection.isCollapsed) return '';
  const range = selection.getRangeAt(0), { startContainer, startOffset, endContainer, endOffset } = range;
  return joinPieces([...root.querySelectorAll('span[data-row]')].filter(span => range.intersectsNode(span)).map(span => {
    const from = span.contains(startContainer) && startContainer !== span ? startOffset : 0, to = span.contains(endContainer) && endContainer !== span ? endOffset : undefined;
    return { row: Number(span.dataset.row), col: Number(span.dataset.col) + from, text: span.textContent.slice(from, to) };
  }).filter(({ text }) => text));
}

export const fromBase64 = data => new TextDecoder().decode(Uint8Array.from(atob(data), letter => letter.charCodeAt(0)));
