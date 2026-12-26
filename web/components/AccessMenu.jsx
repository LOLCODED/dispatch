import { Check, ChevronDown, Folder, GitBranch, Shield, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import '@/components/devices/devices.css';
import './composer-choices.css';

const modes = {
  full: ['Full access', 'Everything on that device, and Claude’s own tools like Chrome', ShieldAlert],
  home: ['Home folder', 'Changes only your home folder. No network', Folder],
  worktrees: ['Worktrees only', 'Changes only its own copy of the project. No network', GitBranch],
};

// What the next message may touch. `usual` is the mode that applies when nothing is chosen, and `only` the one a project insists on.
export function AccessMenu({ value, usual, only = null, disabled, onChange }) {
  const current = value || usual, [name] = modes[current] ?? ['Usual access'], Icon = current === 'full' ? ShieldAlert : Shield;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" className="composer-choice" data-risk={current === 'full' || undefined} aria-label={`Worker access · ${name}`} title={`What it may touch: ${name}`} disabled={disabled}>
      <Icon size={16} aria-hidden="true"/><span>{name}</span><ChevronDown aria-hidden="true"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu">
      {Object.entries(modes).map(([id, [title, note, Mark]]) => <DropdownMenuItem key={id} className="device-option" data-risk={id === 'full' || undefined} disabled={Boolean(only) && id !== only} aria-current={id === current || undefined} onSelect={() => onChange(id)}>
        <Mark aria-hidden="true"/><span><strong>{title}</strong><small>{note}</small></span>{id === usual && <Badge variant="outline">Default</Badge>}{id === current && <Check aria-hidden="true"/>}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
