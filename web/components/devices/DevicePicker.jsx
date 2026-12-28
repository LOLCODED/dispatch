import { AccountMarks, AccountText } from '@/components/devices/AccountText';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MissingConnection } from './Connections';
import { DeviceIcon } from './DeviceIcon';
import { accountText, lastSeen, useDevices, useHere } from '@/lib/devices';
import { framed } from '@/lib/there.mjs';
import { navigate } from '@/lib/workspace';
import './devices.css';

function Option({ device, name, detail, chosen, onChoose }) {
  return <DropdownMenuItem className="device-option" onSelect={onChoose} aria-current={chosen || undefined}>
    <DeviceIcon device={device}/><span><strong>{name}</strong><small>{detail}</small></span>{chosen && <Check aria-hidden="true"/>}
  </DropdownMenuItem>;
}

const serverDetail = server => server.online ? accountText(server) : `${lastSeen(server.seen)}. A chat waits until it is back.`;

// On another device's own screen there is nothing to choose, so it says where you are and how to choose.
function DeviceHere({ device }) {
  const where = framed ? `This chat is on ${device.name}` : `You are on ${device.name}’s own screen`;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="device-picker" data-server aria-label={`Runs on ${device.name}. Why?`} title={where}>
      <DeviceIcon device={device}/><span>{device.name}</span><ChevronDown aria-hidden="true"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu">
      <DropdownMenuLabel>{where}</DropdownMenuLabel>
      <Option device={device} name={device.name} detail={framed ? 'Its next messages run there too' : 'Chats started here run here'} chosen onChoose={() => {}}/>
      <DropdownMenuSeparator/>
      <p className="device-hint">{framed ? 'Start a new chat to choose another device.' : 'Open dispatch on your own computer to choose where a chat runs.'}</p>
    </DropdownMenuContent>
  </DropdownMenu>;
}

// Where the next message runs. It stays hidden while this computer is the only place there is.
export function DevicePicker({ value, onChange, disabled, working = false }) {
  const { usable } = useDevices(), here = useHere(), server = usable.find(item => item.origin === value);
  if (!usable.length) return here.away ? <DeviceHere device={here}/> : null;
  const name = server?.name ?? here.name, where = server ? `Runs on ${name} · ${serverDetail(server)}` : `Runs on ${here.said}`;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="device-picker" disabled={disabled || working} data-server={Boolean(server) || undefined} data-offline={server && !server.online || undefined} aria-label={`Runs on ${name}. Change device`} title={working ? `${where}. You can change it once this answer is done.` : where}>
      <DeviceIcon device={server ?? here}/><span>{name}{server && <small>{server.online ? <AccountMarks device={server}/> : 'Offline'}</small>}</span><ChevronDown aria-hidden="true"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="device-menu">
      <DropdownMenuLabel>Device this chat runs on</DropdownMenuLabel>
      <Option device={here} name={here.name} detail={here.staysOn ? 'Keeps going when your other devices are off' : `Stops when you turn ${here.said} off`} chosen={!server} onChoose={() => onChange('')}/>
      {usable.map(item => <Option key={item.origin} device={item} name={item.name} detail={item.online ? <AccountText device={item}/> : serverDetail(item)} chosen={item.origin === value} onChoose={() => onChange(item.origin)}/>)}
      <DropdownMenuSeparator/>
      {here.away ? <p className="device-hint">{framed ? `This chat is on ${here.name}, so these are the devices ${here.name} is connected to.` : `These are the devices ${here.name} is connected to.`}</p>
        : <DropdownMenuItem className="device-option" onSelect={() => navigate('/setup/devices')}><Plus aria-hidden="true"/>Connect a device</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

// Said before anything is sent: what leaves this computer when the chosen server does not store this profile, and what is missing there.
export function DeviceNote({ value, projects = [], remotes }) {
  const { self, usable, shared } = useDevices(), about = remotes ?? projects.map(id => self.repositories?.[id]).filter(Boolean), server = usable.find(item => item.origin === value);
  if (!server) return null;
  return <>{shared.origin !== value && <p className="device-note" role="status">Only this chat is sent to {server.name}. The rest of this profile stays where it is.</p>}<MissingConnection server={server} remotes={about}/></>;
}
