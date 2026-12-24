import { Tooltip } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { shortcutLabel, usePreferences } from '@/lib/preferences';
import './tile-bar.css';

const named = (tile, { labelled, detach }) => ['walkthrough', 'activity', 'widget'].includes(tile) || labelled || detach;

function TileToggle({ tile, spec, shortcut, layout, compact }) {
  const { title, icon: Icon, live } = spec, full = layout.full === tile;
  const pressed = layout.full ? full : compact ? layout.visible[0] === tile : layout.isOpen(tile);
  const press = () => compact ? (layout.full || tile === 'walkthrough' ? layout.show(tile) : layout.focus(tile)) : layout.toggle(tile);
  return <Tooltip label={`${title} · ${shortcut}`}>
    <Button variant="ghost" aria-label={title} aria-keyshortcuts={shortcut} className={`tile-toggle ${live ? 'is-live' : ''} ${full ? 'is-full' : ''}`} aria-pressed={pressed} onClick={press}>
      <Icon size={14} aria-hidden="true"/>{(!compact || named(tile, spec)) && <span className="walkthrough-tab-label">{title}</span>}
    </Button>
  </Tooltip>;
}

// Down the right side where there is room, in the top bar on a narrow screen.
export function TileBar({ tiles, available, layout, compact }) {
  const { keybinds } = usePreferences();
  if (available.length < 2) return null;
  return <div className={`tile-switcher ${compact ? '' : 'is-rail'}`} role="group" aria-label="Tiles">{available.map((tile, index) => {
    const shortcut = shortcutLabel(`${keybinds.tileFocus}+${index + 1}`);
    return tiles[tile].action?.(shortcut, compact ? 'bottom' : 'left') ?? <TileToggle key={tile} tile={tile} spec={tiles[tile]} shortcut={shortcut} layout={layout} compact={compact}/>;
  })}</div>;
}
