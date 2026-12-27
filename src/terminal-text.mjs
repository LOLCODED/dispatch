// The words on a terminal's screen, from the last frame its helper sent.
export function terminalText(frame) {
  try {
    const { tail, spans } = JSON.parse(frame), rows = [];
    if (typeof tail === 'string') return tail;
    for (const [row, , text] of spans) rows[row] = `${rows[row] ?? ''}${text}`;
    return Array.from(rows, row => row?.trimEnd() ?? '').join('\n').trim();
  } catch { return ''; }
}
