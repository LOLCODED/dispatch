export function slotAt(spans, position) {
  const index = spans.findIndex(span => position < span.end);
  return index < 0 ? spans.length - 1 : index;
}

// How far each item moves when the one at `from` is held over `to`: those between close its gap, and its own place follows.
export function roomFor(spans, from, to) {
  const low = Math.min(from, to), high = Math.max(from, to);
  if (low < 0 || from === to) return spans.map(() => 0);
  const own = to > from ? spans[to].end - spans[from].end : spans[to].start - spans[from].start;
  const gap = to > from ? spans[from + 1].start - spans[from].start : spans[from - 1].end - spans[from].end;
  return spans.map((_, index) => index === from ? own : index >= low && index <= high ? -gap : 0);
}
