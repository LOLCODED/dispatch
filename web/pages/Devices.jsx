import { useState } from 'react';
import { Ellipsis, ExternalLink, Laptop, Plus, Server, Trash2 } from 'lucide-react';
import { AgentSetup } from '@/components/devices/AgentSetup';
import { DeviceAccess } from '@/components/devices/DeviceAccess';
import { JoinServer } from '@/components/devices/JoinServer';
import { Select } from '@/components/Select';
import { IconButton } from '@/components/IconButton';
import { SettingsLayout } from '@/components/SettingsLayout';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { deviceMeaning, hostOf, lastSeen, permissionText, readyProviders, refresh, runLimits, useDevices } from '@/lib/devices';
import { forgetDevice, openDevice } from '@/lib/shell.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import '@/components/devices/devices.css';

const openScreen = async ({ origin, name }) => openDevice(origin, (await api('/api/devices/screen', { origin })).url, name);
async function forget(origin) {
  const result = await api('/api/devices/forget', { origin });
  forgetDevice(origin);
  refresh();
  return result;
}

function RemoveServer({ server, onClose }) {
  const { shared } = useDevices(), { busy, error, perform } = useAction(), [left, setLeft] = useState(null);
  const remove = () => perform(async () => { const result = await forget(server.origin); if (result.left) onClose(); else setLeft(false); });
  if (left === false) return <Modal title={`${server.name} was removed here`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}><p>{server.name} could not be reached, so it still lists this computer. Remove it there too, under Settings, Devices.</p></Modal>;
  return <Modal title={`Remove ${server.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={remove}>Remove</Button></>}>
    <p>No profile on this computer can run chats on {server.name} any more. Chats already finished there stay in your list.</p>
    {shared.origin === server.origin && <p>This profile stays stored on {server.name}. That is a separate choice, under Profiles.</p>}<Problem>{error}</Problem>
  </Modal>;
}

const status = server => server.revoked ? ['problem', 'It removed this computer. Remove it here, then add it again.'] : server.online ? ['online', 'Online'] : ['offline', lastSeen(server.seen)];
const runsText = server => !server.access.includes('run') ? 'Not allowed for this computer' : runLimits[server.runs] ?? runLimits.off;

function ServerCard({ server }) {
  const { shared, chats } = useDevices(), [dialog, open] = useState(''), { error, perform } = useAction(), [state, text] = status(server), waiting = chats.filter(chat => chat.origin === server.origin && ['waiting', 'sent'].includes(chat.state)).length;
  return <section className="device-card" aria-label={`Server ${server.name}`}>
    <header><Server aria-hidden="true"/><div><h2>{server.name}</h2><small>{hostOf(server.origin)} · <span className="device-status" data-state={state} role="status">{text}</span></small></div>
      <Button variant="outline" size="sm" onClick={() => perform(() => openScreen(server))}><ExternalLink aria-hidden="true"/>Open this device</Button>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Options for ${server.name}`} title="Options"><Ellipsis aria-hidden="true"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => open('remove')}><Trash2 aria-hidden="true"/>Remove server</DropdownMenuItem></DropdownMenuContent></DropdownMenu></header>
    <dl className="device-facts">
      <dt>Runs your chats</dt><dd>{runsText(server)}</dd>
      <dt>Signed in</dt><dd>{readyProviders(server).join(', ') || 'No agent yet. Open this device to add one.'}</dd>
      {server.account && <><dt>Accounts</dt><dd>{server.account}</dd></>}
      <dt>This profile</dt><dd>{shared.origin === server.origin ? 'Stored here' : 'Not stored here'}</dd>
      {waiting > 0 && <><dt>Now</dt><dd>{waiting} {waiting === 1 ? 'chat' : 'chats'} running or waiting</dd></>}
    </dl>
    {server.asking && <p className="muted device-card-note">Waiting for approval of: {server.asking.wants?.map(item => permissionText[item][0].toLowerCase()).join(', ')}. It must show {server.asking.number}.</p>}
    {!server.access.includes('run') && !server.revoked && <div className="device-card-note"><Button variant="outline" size="sm" onClick={() => open('ask')}>Ask to run chats there</Button></div>}
    {server.access.includes('run') && server.runs === 'off' && <Notice kind="caution" title={`${server.name} is not running chats for others.`}>Open this device and turn it on under Settings, Devices.</Notice>}
    {server.online && server.access.includes('manage') && <DeviceAccess origin={server.origin} server={server.name}/>}
    <Problem>{error}</Problem>
    {dialog === 'remove' && <RemoveServer server={server} onClose={() => open('')}/>}
    {dialog === 'ask' && <JoinServer use="run" address={server.origin} onClose={() => open('')}/>}
  </section>;
}

function EarlierServer({ screen: item }) {
  const [connecting, connect] = useState(false), { error, perform } = useAction();
  return <li className="device-row"><Server aria-hidden="true"/><span><strong>{item.name}</strong><small>{hostOf(item.origin)} · You opened its own screen before. It is not connected to this profile.</small></span>
    <Button variant="ghost" size="sm" onClick={() => perform(() => openScreen(item))}><ExternalLink aria-hidden="true"/>Open this device</Button><Button variant="outline" size="sm" onClick={() => connect(true)}>Connect</Button><IconButton label={`Remove ${item.name}`} icon={Trash2} size="icon-sm" onClick={() => perform(() => forget(item.origin))}/>
    <Problem>{error}</Problem>{connecting && <JoinServer use="run" address={item.origin} onClose={() => connect(false)}/>}</li>;
}

function SettingField({ label, name, value, description }) {
  const { busy, error, perform } = useAction();
  const save = event => { const next = event.target.value.trim(); if (next !== value) perform(async () => { await api('/api/settings', { key: name, value: next }); refresh(); }); };
  return <div className="setting-row"><div><label htmlFor={name}>{label}</label><p className="muted">{description}</p><Problem>{error}</Problem></div><Input id={name} className="max-w-56" key={value} defaultValue={value} maxLength={60} disabled={busy} onBlur={save}/></div>;
}

function OwnServer({ server }) {
  const { busy, error, perform } = useAction();
  return <>
    <Notice kind="note" title={`You are on ${server.name}’s own screen.`}>Chats, repositories and terminals here are on {server.name}. Your computers reach it at {hostOf(server.origin)}.</Notice>
    <section className="panel" aria-label="This server"><h2>This server</h2>
      <SettingField label="Name" name="devices.name" value={server.name} description="What your other devices call it."/>
      <SettingField label="Accounts" name="devices.account" value={server.account ?? ''} description="Whose sign-ins it uses, such as personal or work. Shown wherever you choose where a chat runs."/>
      <div className="setting-row"><div><label htmlFor="runs">Run chats for my computers</label><p className="muted">Off until you turn it on. A chat sent here never gets more access than this, and turning it off stops the ones running.</p></div>
        <Select id="runs" value={server.runs} disabled={busy} onChange={event => perform(async () => { await api('/api/settings', { key: 'devices.runs', value: event.target.value }); refresh(); })}>{Object.entries(runLimits).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></div>
      <Problem>{error}</Problem></section>
    <AgentSetup place={server.name}/>
    <DeviceAccess server={server.name}/>
  </>;
}

export function Devices() {
  const { servers, screens, server } = useDevices(), [adding, add] = useState(false);
  return <SettingsLayout title="Devices" description={`${deviceMeaning} What you are working on is a profile, and is kept separately.`} actions={!server && <Button size="sm" onClick={() => add(true)}><Plus aria-hidden="true"/>Add a server</Button>}>
    {server ? <OwnServer server={server}/> : <>
      <section className="device-card" aria-label="This computer"><header><Laptop aria-hidden="true"/><div><h2>This computer</h2><small>Always available. Its chats stop when you turn it off.</small></div></header><AgentSetup place="this computer"/></section>
      {servers.map(item => <ServerCard key={item.origin} server={item}/>)}
      {screens.length > 0 && <section className="panel" aria-label="Servers you opened before"><h2>Servers you opened before</h2><ul className="device-list">{screens.map(item => <EarlierServer key={item.origin} screen={item}/>)}</ul></section>}
      {!servers.length && !screens.length && <p className="muted device-card-note">Add a server to keep chats running while this computer is off. A server is another computer running dispatch.</p>}
      {adding && <JoinServer use="run" onClose={() => add(false)}/>}
    </>}
  </SettingsLayout>;
}
