import { Check, ChevronDown, Pin } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/lib/workspace';
import { accessChoices, accessLook, accessProblem } from '@/lib/access';
import '@/components/devices/devices.css';
import './composer-choices.css';

function AccessOption({ mode, current, standard, only, provider, onChange }) {
  const { state } = useWorkspace(), [title, note, Mark] = accessLook(mode), problem = accessProblem(mode, provider, state.providerContracts);
  return <DropdownMenuItem className="device-option" data-risk={mode === 'full' || undefined} disabled={Boolean(only) && mode !== only || Boolean(problem)} aria-current={mode === current || undefined} onSelect={() => onChange(mode)}>
    <Mark aria-hidden="true"/><span><strong>{title}</strong><small>{problem ?? note}</small></span>{mode === standard && <Badge variant="outline">Default</Badge>}{mode === current && <Check aria-hidden="true"/>}
  </DropdownMenuItem>;
}

// How far the next message may go. `usual` applies when nothing is chosen, `standard` is what new chats start with, and `only` is the one a project insists on.
export function AccessMenu({ value, usual, standard = usual, only = null, provider, disabled, onChange, onDefault }) {
  const current = value || usual, [name, , Icon] = accessLook(current), modes = Object.keys(accessChoices);
  if (current && !modes.includes(current)) modes.push(current);
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" className="composer-choice" data-risk={current === 'full' || undefined} aria-label={`Worker access · ${name}`} title={`When it asks you: ${name}`} disabled={disabled}>
      <Icon size={16} aria-hidden="true"/><span>{name}</span><ChevronDown aria-hidden="true"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu">
      {modes.map(mode => <AccessOption key={mode} {...{ mode, current, standard, only, provider, onChange }}/>)}
      {onDefault && !only && accessChoices[current] && current !== standard && <><DropdownMenuSeparator/><DropdownMenuItem className="device-option" onSelect={() => onDefault(current)}><Pin aria-hidden="true"/><span>Use {name} for new chats</span></DropdownMenuItem></>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
