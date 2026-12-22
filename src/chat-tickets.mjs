const written = /(?<![\w/])[A-Z][A-Z0-9]{1,9}#\d{1,9}\b/;
const known = new WeakMap();
export const ticketReference = text => written.exec(text ?? '')?.[0] ?? null;

function detected(live, word) {
  try { return live.connectors.detect(word)?.ref ?? null; } catch { return null; }
}

function mentioned(live, text) {
  const words = [...new Set((text ?? '').split(/\s+/).map(word => word.replace(/^[(<["']+|[)>\]"',.;:!?]+$/g, '')))].filter(word => /\d/.test(word) && word.length < 500).slice(0, 80);
  for (const word of words) {
    const ref = detected(live, word);
    if (ref) return ref.reference ?? (/^https?:/i.test(word) ? String(ref.id) : word);
  }
  return ticketReference(text);
}

// The ticket a turn is about: the one it was started from, else the first one its request names.
export function ticketOf(live, run) {
  if (run.ticket?.tracker) return { ticketLabel: run.ticket.reference ?? String(run.ticket.id), ticketTitle: run.ticket.title ?? null };
  if (!known.has(run)) known.set(run, mentioned(live, run.input));
  return { ticketLabel: known.get(run), ticketTitle: null };
}
