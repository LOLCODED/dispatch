import { Coffee } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import './composer-choices.css';

export function AfkToggle({ on, disabled, onChange }) {
  const label = on ? 'AFK is on: it takes the recommended choice and keeps going' : 'AFK: take the recommended choice and never stop to ask';
  return <IconButton type="button" className="afk-toggle" label={label} icon={Coffee} aria-pressed={on} disabled={disabled} onClick={() => onChange(!on)}/>;
}
