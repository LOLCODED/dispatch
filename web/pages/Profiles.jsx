import { useState } from 'react';
import { CircleUserRound } from 'lucide-react';
import { ConnectDevice } from '@/components/devices/ConnectDevice';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { Select } from '@/components/Select';
import { SettingsLayout } from '@/components/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { lastSeen, profileMeaning, refresh, useDevices } from '@/lib/devices';
import { canSwitchProfiles, openProfile, showProfiles } from '@/lib/shell.mjs';
import { useAction } from '@/lib/use-action';
import { api, Link } from '@/lib/workspace';
import '@/components/devices/devices.css';

const here = '';

function MoveProfile({ profile, to, onClose }) {
  const { busy, error, perform } = useAction(), { self } = useDevices(), name = to?.name ?? self.name;
  const move = () => perform(async () => { await api('/api/devices/profile', { id: profile.id, keepOn: to?.origin ?? here }); refresh(); onClose(); });
  return <Modal title={`Keep ${profile.name} on ${name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={move}>Move it</Button></>}>
    <p>{profile.contents} move to {name}. {to ? 'It stays open here, and you can work offline: changes are sent when you are back.' : 'Other devices can open it only if you let them use this computer.'}</p>
    <p className="muted">Never moved: agent sign-ins, terminals, repositories and files.</p>
    {to && <Notice kind="note" title={`This does not decide where chats run.`}>You still choose that beside the message box, for each chat.</Notice>}
    <Problem>{error}</Problem>
  </Modal>;
}

const seenText = item => item.here ? 'this computer' : item.online ? 'now' : lastSeen(item.seen).toLowerCase();

function OpenOn({ profile, device }) {
  const { self } = useDevices();
  if (!device && self.reach !== 'on') return <p className="muted device-card-note">Only this computer can open it. To open it elsewhere, keep it on a device that stays on, or <Link href="/setup/devices" className="underline underline-offset-2">let your other devices use this one</Link>.</p>;
  return <><dl className="device-facts"><dt>Open on</dt><dd>{profile.openOn.map(item => <div key={item.name}>{item.name} · {seenText(item)}</div>)}</dd></dl>
    <p className="muted device-card-note">Which devices may open it is set for each one, under Devices on {device?.name ?? self.name}.</p></>;
}

function CurrentProfile({ profile }) {
  const { self, servers } = useDevices(), [moving, move] = useState(null), device = servers.find(item => item.origin === profile.keptOn);
  const places = servers.filter(item => item.access.includes('manage') || item.origin === profile.keptOn);
  return <section className="device-card" aria-label={`Profile ${profile.name}`}>
    <header><CircleUserRound aria-hidden="true"/><div><h2>{profile.name}</h2><small>Open now{device ? ` · ${profile.status ?? 'Up to date'}` : ''}</small></div></header>
    <div className="setting-row profile-home"><div><label htmlFor="kept-on">Kept on</label><p className="muted">{device ? `${device.name} holds it, and this computer has a copy for working offline.` : 'Nothing in it leaves this computer, except chats you choose to run elsewhere.'}</p></div>
      <Select id="kept-on" value={profile.keptOn ?? here} onChange={event => move({ to: servers.find(item => item.origin === event.target.value) })}><option value={here}>{self.name} (this computer)</option>{places.map(item => <option key={item.origin} value={item.origin}>{item.name}</option>)}</Select></div>
    <OpenOn profile={profile} device={device}/>
    {moving && <MoveProfile profile={profile} to={moving.to} onClose={() => move(null)}/>}
  </section>;
}

function ProfileGroup({ device, name, profiles }) {
  if (!profiles.length) return null;
  return <section className="panel" aria-label={`Profiles on ${name}`}><h2 className="device-inline"><DeviceIcon device={device}/>On {name}{device && !device.online && <small className="muted">Offline</small>}</h2>
    <ul className="device-list">{profiles.map(profile => <li key={profile.id} className="device-row"><CircleUserRound aria-hidden="true"/><span><strong>{profile.name}</strong><small>{profile.detail}</small></span>
      <Button variant="outline" size="sm" disabled={device && !device.online && !profile.open} onClick={() => openProfile(device?.origin, profile.id)}>Open</Button></li>)}</ul></section>;
}

export function Profiles() {
  const { self, servers, profiles } = useDevices(), current = profiles.find(profile => profile.current), [connecting, connect] = useState(false);
  return <SettingsLayout title="Profiles" description={`${profileMeaning} It is kept on one device, and any device you allow can open it.`} actions={canSwitchProfiles() && <Button variant="outline" size="sm" onClick={() => showProfiles()}>Add, rename or delete</Button>}>
    {current && <CurrentProfile profile={current}/>}
    <ProfileGroup name={`${self.name} (this computer)`} profiles={profiles.filter(profile => !profile.current && !profile.keptOn)}/>
    {servers.map(device => <ProfileGroup key={device.origin} device={device} name={device.name} profiles={device.profiles.filter(profile => profile.id !== current?.id)}/>)}
    {!servers.length && <div className="device-heading panel"><div><h2>Profiles on your other devices</h2><p className="muted">Connect a device to open the profiles kept on it.</p></div><Button variant="outline" size="sm" onClick={() => connect(true)}>Connect a device</Button></div>}
    {connecting && <ConnectDevice onClose={() => connect(false)}/>}
  </SettingsLayout>;
}
