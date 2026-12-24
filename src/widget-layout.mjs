export const builtinWidgets = { terminal: 'Terminal', workflows: 'Workflows' };
export const widgetSpans = { w: [2, 3, 4, 6], h: [1, 2] };
export const defaultHome = [];
// Saved layouts and older devices still name these. Refusing them would lose the rest of the layout.
const retiredWidgets = ['needs', 'active', 'review'];
export const currentHome = items => items.filter(item => !retiredWidgets.includes(item.id));
export const terminalSize = { w: 4, h: 2 };
export const madeId = id => `made:${id}`;

const widgetId = id => typeof id === 'string' && (Object.hasOwn(builtinWidgets, id) || retiredWidgets.includes(id) || /^made:[a-f0-9-]{36}$/.test(id));
export const validHome = items => Array.isArray(items) && items.length <= 40 && new Set(items.map(item => item?.id)).size === items.length &&
  items.every(item => widgetId(item?.id) && widgetSpans.w.includes(item.w) && widgetSpans.h.includes(item.h));

export function moveWidget(items, id, target) {
  const from = items.findIndex(item => item.id === id), to = items.findIndex(item => item.id === target);
  if (from < 0 || to < 0 || from === to) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const nearestSpan = (kind, value) => widgetSpans[kind].reduce((best, span) => Math.abs(span - value) < Math.abs(best - value) ? span : best);

const verbs = /^(?:please |can you |could you )?(?:make|create|build|add|remove|move|put|swap|resize|rearrange|arrange|reorder|change|update|show|hide)\b/i;
// "Add a widget to Storefront" is work in that repository, so a named one always wins.
export const widgetCommand = text => /^\s*\/widget(?:\s|$)/i.test(text);
export function widgetRequest(text, repositoryNames = []) {
  if (widgetCommand(text)) return true;
  const line = text.trim().split('\n')[0], lower = line.toLowerCase();
  if (!verbs.test(line) || !/\bwidgets?\b/i.test(line)) return false;
  return !repositoryNames.some(name => lower.includes(name.toLowerCase()));
}
