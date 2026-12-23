// A link longer than the terminal is wide continues at the start of the next full row.
export function terminalLink({ spans = [], cols = 0 } = {}) {
  const rows = [];
  for (const [row, col, text] of spans) rows[row] = (rows[row] ?? '').padEnd(col) + text;
  const text = rows.reduce((all, row = '') => all + (cols && row.trimEnd().length >= cols ? row : row.trimEnd() + '\n'), '');
  const found = text.match(/https:\/\/[^\s"'<>]+/)?.[0].replace(/[.,;:)\]]+$/, '');
  return found && URL.canParse(found) ? found : null;
}
