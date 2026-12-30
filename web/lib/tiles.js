import { useCallback, useEffect, useState } from 'react';
import { preference, savePreference } from '@/lib/workspace';
import { leadingView, panelOf, savedPanels, viewsIn } from '@/lib/panels.mjs';
import { layoutPolicy, managedTiles } from '@/lib/run-layouts.mjs';

const extraTile = tile => typeof tile === 'string' && (tile.startsWith('extension/') || tile === 'terminal');
const storageKey = mode => mode === 'default' ? 'dispatch-tiles' : `dispatch-tiles-${mode}`;

function defaultsFor(mode) {
  const { order, open, ratio } = layoutPolicy(mode);
  return { order, open, ratio };
}

// The layout's automation decides when the diff and browser open, so a saved layout keeps only the tiles you chose.
function readLayout(mode) {
  const defaults = defaultsFor(mode), chosen = tile => (defaults.order.includes(tile) || extraTile(tile)) && !managedTiles.includes(tile) && tile !== 'terminal';
  try {
    const saved = JSON.parse(preference(storageKey(mode), 'null'));
    if (!saved || !Array.isArray(saved.order) || !Array.isArray(saved.open)) return defaults;
    const placed = savedPanels(saved.order), order = [...placed.filter(tile => defaults.order.includes(tile) || extraTile(tile)), ...defaults.order.filter(tile => !placed.includes(tile))];
    return { order, open: savedPanels(saved.open).filter(chosen), ratio: clampRatio(saved.ratio ?? defaults.ratio) };
  } catch { return defaults; }
}

export const clampRatio = ratio => Math.min(0.8, Math.max(0.25, Number(ratio) || 0.56));

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query), update = () => setMatches(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function withOpen(layout, tile) {
  return layout.open.includes(tile) ? layout : { ...layout, open: [...layout.open, tile] };
}

function withoutOpen(layout, tile, available) {
  const remaining = layout.open.filter(item => item !== tile && available.includes(item));
  return remaining.length ? { ...layout, open: layout.open.filter(item => item !== tile) } : layout;
}

// Master/stack tiling: the first visible tile is primary, the rest share the side column. One tile can take the whole run area.
export function useTiles(available, mode = 'default', reviewKey = null) {
  const [layout, setLayout] = useState(() => readLayout(mode)), [focused, setFocused] = useState(null), [selection, selectFull] = useState({ reviewKey: null, tile: null });
  const full = selection.reviewKey === reviewKey ? selection.tile : reviewKey ? 'changes' : null, reviewing = selection.reviewKey === reviewKey ? null : reviewKey;
  const setFull = useCallback(next => selectFull(current => {
    const active = current.reviewKey === reviewKey ? current.tile : reviewKey ? 'changes' : null;
    return { reviewKey, tile: typeof next === 'function' ? next(active) : next };
  }), [reviewKey]);
  useEffect(() => { savePreference(storageKey(mode), JSON.stringify(layout)); }, [layout, mode]);
  const order = [...layout.order, ...available.filter(tile => extraTile(tile) && !layout.order.includes(tile))];
  const visible = order.filter(tile => available.includes(tile) && layout.open.includes(tile));
  const shown = visible.length ? visible : ['chat'];
  const fullTile = full && available.includes(full) ? full : null;
  const focusedTile = shown.includes(focused) || focused === fullTile ? focused : shown[0];
  const focus = useCallback(tile => setLayout(current => withOpen({ ...current, order: [tile, ...current.order.filter(item => item !== tile)] }, tile)), []);
  const swap = useCallback((tile, target) => setLayout(current => {
    if (tile === target || !order.includes(tile) || !order.includes(target)) return current;
    return { ...current, order: order.map(item => item === tile ? target : item === target ? tile : item) };
  }), [order.join()]);
  const open = useCallback(tile => setLayout(current => withOpen(current, tile)), []);
  const show = useCallback(tile => {
    if (reviewing && tile === 'changes') return;
    if (reviewing) focus(tile);
    else open(tile);
    setFocused(tile);
    setFull(current => current && !reviewing ? tile : null);
  }, [focus, open, reviewing, setFull]);
  const toggle = useCallback(tile => {
    if (fullTile === tile) { setFull(null); return; }
    if (fullTile) { show(tile); return; }
    setLayout(current => current.open.includes(tile) ? withoutOpen(current, tile, available) : withOpen(current, tile));
  }, [available.join(), fullTile, setFull, show]);
  const close = useCallback(tile => setLayout(current => withoutOpen(current, tile, available)), [available.join()]);
  const enterFull = useCallback(tile => { setFocused(tile); setFull(tile); setLayout(current => withOpen(current, tile)); }, [setFull]);
  const exitFull = useCallback(() => setFull(null), [setFull]);
  const toggleFull = useCallback((tile = focusedTile) => fullTile ? exitFull() : enterFull(tile), [focusedTile, fullTile, enterFull, exitFull]);
  const setRatio = useCallback(ratio => setLayout(current => ({ ...current, ratio: clampRatio(ratio) })), []);
  return { visible: shown, ratio: layout.ratio, focused: focusedTile, full: fullTile, reviewing: fullTile ? reviewing : null, focus, swap, open, show, toggle, close, toggleFull, enterFull, exitFull, setFocused, setRatio, isOpen: tile => shown.includes(tile) };
}

// Callers name what they want to see; this opens the panel it lives in and picks it there.
export function useViews(layout, views, lead) {
  const [picks, setPicks] = useState({});
  const viewOf = panel => leadingView({ panel, views, picked: picks[panel], reviewing: layout.reviewing, lead });
  const pick = view => { if (panelOf(view) !== view) setPicks(current => ({ ...current, [panelOf(view)]: { view, during: layout.reviewing } })); };
  const to = action => view => { pick(view); layout[action](panelOf(view)); };
  const close = view => { if (panelOf(view) === view || !viewsIn(panelOf(view), views).some(item => item !== view)) layout.close(panelOf(view)); };
  return { ...layout, focus: to('focus'), open: to('open'), show: to('show'), enterFull: to('enterFull'), close, pick, viewOf,
    viewsIn: panel => viewsIn(panel, views), fullView: layout.full && (viewOf(layout.full) ?? layout.full), isViewing: view => layout.isOpen(panelOf(view)) && viewOf(panelOf(view)) === view };
}
