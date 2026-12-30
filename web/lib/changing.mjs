const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

export function changeStatus(view) {
  if (!view) return 'A file the agent changes';
  if (view.gone) return 'No longer there';
  if (view.working) return view.changes ? `The agent is changing it · ${count(view.changes, 'change')} so far` : 'The agent is changing it';
  return view.undone ? 'Changes undone' : view.changes ? count(view.changes, 'change') : 'No changes';
}

export const changedCount = view => count(view.changes, 'change');
export const spotMessage = (words, { where, text }, name) => `${words.trim()}\n\nThis is about ${where}${text ? ` (“${text.slice(0, 200)}”)` : ''} in ${name}.`;

const spots = view => view?.sheets ? view.sheets.flatMap(sheet => sheet.rows.flatMap(row => row.cells.map(cell => [`${sheet.name}!${cell.at}`, cell.text]))) : (view?.lines ?? []).filter(line => line.type === 'added').map(line => [line.text, 'added']);

// What arrived since the last look, so only that lights up.
export function arrived(before, now) {
  if (!before) return new Set();
  const known = new Map(spots(before));
  return new Set(spots(now).filter(([place, text]) => known.get(place) !== text).map(([place]) => place));
}
