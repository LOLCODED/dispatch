const inside = { changes: ['walkthrough', 'diff', 'checks'], live: ['app', 'job', 'browser', 'widget', 'subchats'] };
const homes = Object.fromEntries(Object.entries(inside).flatMap(([panel, views]) => views.map(view => [view, panel])));
const retired = { files: 'changes', activity: 'chat', backend: 'chat' };

export const panelOf = view => homes[view] ?? view;
export const viewsIn = (panel, views) => (inside[panel] ?? []).filter(view => views.includes(view));
export const savedPanels = ids => [...new Set(ids.map(id => retired[id] ?? panelOf(id)))];

export function orderPanels(order, views) {
  const panels = [...new Set(views.map(panelOf))];
  return [...order.filter(panel => panels.includes(panel)), ...panels.filter(panel => !order.includes(panel))];
}

// During a review the walkthrough leads until another view is picked in that same review.
export function leadingView({ panel, views, picked, reviewing = null, lead }) {
  const own = viewsIn(panel, views);
  if (own.includes(picked?.view) && (!reviewing || picked.during === reviewing)) return picked.view;
  return (reviewing ? undefined : own.find(view => view === lead)) ?? own[0] ?? null;
}
