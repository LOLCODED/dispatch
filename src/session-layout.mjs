// A tab owns one split tree. Leaves are session IDs, so moving a panel never
// copies its terminal, conversation or evidence.
export const leaves = tree => typeof tree === 'string' ? [tree] : [...leaves(tree.a), ...leaves(tree.b)];
export const single = id => ({ tree: id, focus: id });

function mapPanels(tree, change) {
  if (typeof tree === 'string') return change(tree);
  const a = mapPanels(tree.a, change), b = mapPanels(tree.b, change);
  if (!a || !b) return a || b;
  return a === tree.a && b === tree.b ? tree : { ...tree, a, b };
}

export function replacePanel(groups, previous, next) {
  const replace = id => id === previous ? next : id;
  return groups.map(g => leaves(g.tree).includes(previous) ? { ...g, tree: mapPanels(g.tree, replace), focus: next } : g);
}

export function prune(groups, keep) {
  return groups.flatMap(group => {
    const tree = mapPanels(group.tree, id => keep(id) ? id : null);
    if (!tree) return [];
    if (typeof tree === 'string') return [single(tree)];
    const ids = leaves(tree);
    return [{ ...group, tree, focus: ids.includes(group.focus) ? group.focus : ids[0] }];
  });
}

export function restoreLayout(saved) {
  if (saved.groups) return saved;
  const { tabs, panes, focus, ratio = 50, vertical, ...rest } = saved;
  const current = panes[focus] ?? panes[0] ?? tabs.at(-1) ?? null;
  const groups = tabs.flatMap(id => {
    if (panes.length < 2 || !panes.includes(id)) return [single(id)];
    return id === current ? [{ tree: { a: panes[0], b: panes[1], ratio, vertical }, focus: current }] : [];
  });
  return { ...rest, groups, current };
}

export function placePanel(groups, source, target, edge, wholeTab = false) {
  const origin = groups.find(g => leaves(g.tree).includes(source));
  const moving = wholeTab && origin ? origin.tree : source;
  const moved = leaves(moving);
  if (moved.includes(target)) return groups;
  if (!edge && origin && typeof moving === 'string') {
    const swap = id => id === source ? target : id === target ? source : id;
    return groups.map(g => {
      const tree = mapPanels(g.tree, swap);
      return { ...g, tree, focus: leaves(tree).includes(source) ? source : swap(g.focus) };
    });
  }
  const first = edge === 'left' || edge === 'top';
  const split = { a: first ? moving : target, b: first ? target : moving, ratio: 50, vertical: edge === 'top' || edge === 'bottom' };
  const name = groups.find(g => leaves(g.tree).includes(target))?.name;
  return prune(groups, id => !moved.includes(id)).map(g => leaves(g.tree).includes(target)
    ? { ...g, tree: mapPanels(g.tree, id => id === target ? split : id), focus: source, ...(name && { name }) } : g);
}
