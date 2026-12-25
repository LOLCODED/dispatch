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
  return prune(groups, id => id !== next).map(g => leaves(g.tree).includes(previous) ? { ...g, tree: mapPanels(g.tree, replace), focus: replace(g.focus) } : g);
}

export function prune(groups, keep) {
  return groups.flatMap(group => {
    const tree = mapPanels(group.tree, id => keep(id) ? id : null);
    if (!tree) return [];
    const ids = leaves(tree);
    return [{ ...group, tree, focus: ids.includes(group.focus) ? group.focus : ids[0] }];
  });
}

const nameOf = session => session?.project || session?.name || 'Terminal';

// A tab has a name of its own from the start, so closing its first terminal does not rename or close it.
export function named(groups, sessionOf) {
  const taken = new Set(groups.map(group => group.name).filter(Boolean));
  return groups.map(group => {
    if (group.name) return group;
    const base = nameOf(sessionOf(leaves(group.tree)[0])).trim().slice(0, 70);
    let name = base, count = 2;
    while (taken.has(name)) name = `${base} ${count++}`;
    taken.add(name);
    return { ...group, name };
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

const holding = (groups, id) => groups.find(group => leaves(group.tree).includes(id));

// Another window changed the tabs. This one takes them over but stays on its own tab, even when a panel in it is gone.
export function adoptLayout(here, shared) {
  const own = holding(here.groups, here.current), ids = own ? leaves(own.tree) : [];
  const next = holding(shared.groups, here.current) ?? shared.groups.find(group => leaves(group.tree).some(id => ids.includes(id)));
  return { ...shared, current: next?.focus ?? null };
}

// Other tabs can be in other windows, so a place counts only the tabs that this window shows.
export function placeTab(groups, id, index, shown) {
  const moving = holding(groups, id), next = groups.filter(group => group !== moving), strip = next.filter(shown);
  const at = strip[index] ? next.indexOf(strip[index]) : strip.length ? next.indexOf(strip.at(-1)) + 1 : next.length;
  next.splice(at, 0, moving);
  return next;
}

// A popped out window leaves the tab that the main window has open alone.
export const keepCurrent = (groups, current) => (holding(groups, current) ?? groups[0])?.focus ?? null;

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

// Restore surviving leaves before placing new shells. A balanced initial split
// keeps a batch of repositories usable without changing manually resized dividers.
export function shellGroup(saved, ids, placement) {
  let [group] = prune(saved ? [saved] : [], id => ids.includes(id));
  const kept = group ? leaves(group.tree) : [];
  const added = ids.filter(id => !kept.includes(id));
  if (!added.length) return group;
  function split(items, vertical = false) {
    if (items.length === 1) return items[0];
    const middle = Math.ceil(items.length / 2);
    return { vertical, ratio: 50,
      a: split(items.slice(0, middle), !vertical), b: split(items.slice(middle), !vertical) };
  }
  if (!group) return { tree: split(added), focus: added[0] };
  const target = kept.includes(placement?.target) ? placement.target : group.focus;
  const [next] = placePanel([group], added[0], target, placement?.edge || 'right');
  return { ...next, tree: mapPanels(next.tree, id => id === added[0] ? split(added, true) : id) };
}
