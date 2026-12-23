import { Check, ChevronDown, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MissingConnection } from './Connections';
import { DeviceIcon } from './DeviceIcon';
import { accountText, lastSeen, useDevices } from '@/lib/devices';
import { navigate } from '@/lib/workspace';
import './devices.css';

function Option({ device, name, detail, chosen, onChoose }) {
  return <DropdownMenuItem className="device-option" onSelect={onChoose} aria-current={chosen || undefined}>
    <DeviceIcon device={device}/><span><strong>{name}</strong><small>{detail}</small></span>{chosen && <Check aria-hidden="true"/>}
  </DropdownMenuItem>;
}

const serverDetail = server => server.online ? accountText(server) : `${lastSeen(server.seen)}. A chat waits until it is back.`;

// Where the next message runs. It stays hidden until there is more than one place to choose from.
export function DevicePicker({ value, onChange, disabled }) {
  const { usable } = useDevices(), server = usable.find(item => item.origin === value);
  if (!usable.length) return null;
  const name = server?.name ?? 'This computer';
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="device-picker" disabled={disabled} data-server={Boolean(server) || undefined} data-offline={server && !server.online || undefined} aria-label={`Runs on ${name}. Change device`} title={server ? `Runs on ${name} · ${serverDetail(server)}` : 'Runs on this computer'}>
      <DeviceIcon device={server}/><span>{name}{server && <small>{server.online ? accountText(server) : 'Offline'}</small>}</span><ChevronDown aria-hidden="true"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu">
      <DropdownMenuLabel>Device this chat runs on</DropdownMenuLabel>
      <Option name="This computer" detail="Stops when you turn this computer off" chosen={!server} onChoose={() => onChange('')}/>
      {usable.map(item => <Option key={item.origin} device={item} name={item.name} detail={serverDetail(item)} chosen={item.origin === value} onChoose={() => onChange(item.origin)}/>)}
      <DropdownMenuSeparator/>
      <DropdownMenuItem className="device-option" onSelect={() => navigate('/setup/devices')}><Plus aria-hidden="true"/>Connect a device</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

// Said before anything is sent: what leaves this computer when the chosen server does not store this profile, and what is missing there.
export function DeviceNote({ value, projects = [], remotes }) {
  const { self, usable, shared } = useDevices(), about = remotes ?? projects.map(id => self.repositories?.[id]).filter(Boolean), server = usable.find(item => item.origin === value);
  if (!server) return null;
  return <>{shared.origin !== value && <p className="device-note" role="status">Only this chat is sent to {server.name}. The rest of this profile stays where it is.</p>}<MissingConnection server={server} remotes={about}/></>;
}
