import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import './choice-tile.css';

// A choice shown as a picture with a word. One that cannot be changed here still says why, so it stays reachable.
export function ChoiceTile({ icon: Icon, label, hint, on, fixed = false, warn = false, disabled, onPress }) {
  return <Button type="button" variant="ghost" className={cn('choice-tile')} title={hint} aria-pressed={on} aria-disabled={fixed || undefined} data-warn={warn || undefined} disabled={disabled} onClick={fixed ? undefined : onPress}>
    <Icon aria-hidden="true"/><span>{label}</span>
  </Button>;
}
export const ChoiceTiles = ({ label, children }) => <div className="choice-tiles" role="group" aria-label={label}>{children}</div>;
