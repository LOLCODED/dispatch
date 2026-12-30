import { AccountText } from '@/components/devices/AccountText';
import { useState } from 'react';
import { Ellipsis, ExternalLink, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { AgentSetup, ConnectionSetup } from '@/components/devices/AgentSetup';
import { ConnectDevice } from '@/components/devices/ConnectDevice';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { SharedDevice } from '@/components/devices/SharedDevice';
import { UpdateBanner } from '@/components/updates/UpdateBanner';
import { VersionChip, VersionChoice } from '@/components/updates/Versions';
import { IconButton } from '@/components/IconButton';
import { SettingsLayout } from '@/components/SettingsLayout';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { connectionText, deviceMeaning, hostOf, lastSeen, openScreen, refresh, useDevices } from '@/lib/devices';
import { draftChat } from '@/lib/starters';
import { forgetDevice } from '@/lib/shell.mjs';
import { placeOf } from '@/lib/needs.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import '@/components/devices/devices.css';

function RemoveDevice({ device, onClose }) {
  const { busy, error, perform } = useAction(), kept = device.profiles.filter(profile => profile.open).map(profile => profile.name);
  const remove = () => perform(async () => { await api('/api/devices/forget', { origin: device.origin }); forgetDevice(device.origin); refresh(); onClose(); });
  return <Modal title={`Disconnect ${device.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={remove}>Disconnect</Button></>}>
    <p>This computer can no longer run chats on {device.name}. Nothing on {device.name} is deleted.</p>
    {kept.length > 0 && <p>{new Intl.ListFormat('en').format(kept)} {kept.length === 1 ? 'is' : 'are'} kept there, and will close on this computer.</p>}<Problem>{error}</Problem>
  </Modal>;
}

const askToConnect = 'Connect this computer to my other device, so I can ask here how its chats are going.';
const status = device => device.revoked ? ['problem', 'It removed this computer. Disconnect it, then connect again.'] : device.behind ? ['problem', device.problem] : device.online ? ['online', 'Online'] : ['offline', lastSeen(device.seen)];
const runsText = device => !device.access.includes('run') || device.runs === 'off' ? 'No' : `Yes, ${{ worktrees: 'in separate worktrees', home: 'in its home folder', full: 'with full access' }[device.runs]}`;

function ConnectedDevice({ device }) {
  const [removing, remove] = useState(false), { error, perform } = useAction(), [state, text] = status(device);
  return <section className="device-card" aria-label={device.name}>
    <header><DeviceIcon device={device}/><div><h2>{device.name}</h2><small>{hostOf(device.origin)} · <span className="device-status" data-state={state} role="status">{text}</span></small></div><VersionChip origin={device.origin}/>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Options for ${device.name}`} title="Options"><Ellipsis aria-hidden="true"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
        {device.access.includes('manage') && <DropdownMenuItem onSelect={() => perform(() => openScreen(device))}><ExternalLink aria-hidden="true"/>Open its own screen</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => remove(true)}><Trash2 aria-hidden="true"/>Disconnect</DropdownMenuItem></DropdownMenuContent></DropdownMenu></header>
    <dl className="device-facts">
      <dt>Runs your chats</dt><dd>{runsText(device)}</dd>
      <dt>Signed in</dt><dd><AccountText device={device} none="No agent yet"/></dd>
      {device.connections?.some(({ on }) => on) && <><dt>Connections</dt><dd>{device.connections.filter(({ on }) => on).map(connection => connection.state === 'ready' ? connection.name : `${connection.name} (${connectionText(device, connection).toLowerCase()})`).join(', ')}</dd></>}
      <dt>Profiles on it</dt><dd>{device.profiles.map(profile => `${profile.name}${profile.open ? ' (open here)' : ''}`).join(', ') || 'None shared with you'}</dd>
    </dl>
    {device.online && device.access.includes('manage') && <AgentSetup place={device.name} at={placeOf(device.origin)}/>}
    <Problem>{error}</Problem>
    {removing && <RemoveDevice device={device} onClose={() => remove(false)}/>}
  </section>;
}

function EditSelf({ self, onClose }) {
  const { busy, error, perform } = useAction();
  const save = event => { event.preventDefault(); const form = Object.fromEntries(new FormData(event.currentTarget)); perform(async () => { for (const key of ['name', 'account']) if (form[key].trim() !== (self[key] ?? '')) await api('/api/settings', { key: `devices.${key}`, value: form[key].trim() }); refresh(); onClose(); }); };
  return <Modal title="Name and accounts" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-self" disabled={busy}>Save</Button></>}>
    <form id="edit-self" className="device-form" onSubmit={save}><label>Name<Input name="name" required maxLength={60} defaultValue={self.name} autoComplete="off"/></label>
      <label>Accounts<Input name="account" maxLength={60} defaultValue={self.account ?? ''} placeholder="personal, work" autoComplete="off"/></label>
      <p className="muted">Your other devices see both, so you know whose sign-ins a chat will use.</p><Problem>{error}</Problem></form>
  </Modal>;
}

function ThisDevice({ self, away }) {
  const [editing, edit] = useState(false), about = [!away && 'This computer', self.account && `${self.account} accounts`, self.staysOn ? 'Stays on' : 'Its chats stop when you turn it off'].filter(Boolean).join(' · ');
  return <section className="device-card" aria-label="This device"><header><DeviceIcon device={self}/><div><h2>{self.name}</h2><small>{about}</small></div><VersionChip origin={null}/><IconButton label="Name and accounts" icon={Pencil} size="icon-sm" onClick={() => edit(true)}/></header>
    <AgentSetup place={self.name}/><ConnectionSetup place={self.name}/><SharedDevice/>{editing && <EditSelf self={self} onClose={() => edit(false)}/>}</section>;
}

export function Devices() {
  const { self, servers, server } = useDevices(), [connecting, connect] = useState(false);
  return <SettingsLayout title="Devices" description={deviceMeaning} actions={!server && <><Button variant="outline" size="sm" onClick={() => draftChat({ prompt: askToConnect })}><MessageSquare aria-hidden="true"/>Connect in a chat</Button><Button size="sm" onClick={() => connect(true)}><Plus aria-hidden="true"/>Connect a device</Button></>}>
    {server && <Notice kind="note" title={`You are on ${self.name}’s own screen.`}>Everything here belongs to {self.name}, not to the computer in front of you.</Notice>}
    <UpdateBanner/>
    <ThisDevice self={self} away={Boolean(server)}/>
    {servers.map(device => <ConnectedDevice key={device.origin} device={device}/>)}
    <VersionChoice/>
    {connecting && <ConnectDevice onClose={() => connect(false)}/>}
  </SettingsLayout>;
}
