import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import './start-screen.css';

// A page with nothing in it yet: a heading, one calm line, and tiles that each do something in one press.
export function StartScreen({ title, level: Title = 'strong', children }) {
  return <div className="start-screen"><Title className="start-title">{title}</Title>{children}</div>;
}

export const StartLine = ({ children }) => <div className="start-line">{children}</div>;

export function StartTiles({ label, columns, busy, children }) {
  return <div className="start-tiles" role={label && 'group'} aria-label={label} data-columns={columns} aria-busy={busy}>{children}</div>;
}

export function StartTile({ icon: Icon, label, hint, more = false, disabled, onPress }) {
  return <Button type="button" variant="outline" className="start-tile" data-more={more || undefined} title={hint} disabled={disabled} onClick={onPress}>
    <Icon size={30} strokeWidth={more ? 1.5 : undefined} aria-hidden="true"/>{label}
  </Button>;
}

export const StartTileLoading = () => <Skeleton className="start-tile-loading"/>;
