import { useState } from 'react';
import { Cloud, CloudOff, HardDrive } from 'lucide-react';
import { JoinServer } from '@/components/devices/JoinServer';
import { SettingsLayout } from '@/components/SettingsLayout';
import { SwitchRow } from '@/components/Switch';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { hostOf, lastSeen, profileMeaning, refresh, useDevices } from '@/lib/devices';
import { canSwitchProfiles, profileName, showProfiles } from '@/lib/shell.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import '@/components/devices/devices.css';

const Badge = ({ name }) => <span className="profile-badge" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
const serverName = (servers, origin) => servers.find(server => server.origin === origin)?.name ?? hostOf(origin);
const place = (servers, origin) => origin ? `On ${serverName(servers, origin)}` : 'Only on this computer';

const stateText = ({ state, problem, waiting, syncedAt }, server) => {
  if (state === 'problem') return problem.revoked ? `${server} removed this computer. Stop storing it there, then connect again.` : `${problem.message} Trying again.`;
  if (waiting) return `Sending ${waiting} ${waiting === 1 ? 'change' : 'changes'}`;
  return syncedAt ? 'Up to date' : 'Connecting';
};

function StopStoring({ server, onClose }) {
  const { shared } = useDevices(), [erase, setErase] = useState(false), { busy, error, perform } = useAction(), unreachable = shared.state === 'problem';
  const stop = () => perform(async () => { await api('/api/shared/disconnect', { erase, force: unreachable }); refresh(); onClose(); });
  return <Modal title={`Stop storing this profile on ${server}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={stop}>Stop storing it there</Button></>}>
    <p>Chats that ran on this computer stay here. Chats from your other devices leave this computer, and stay on {server}.</p>
    <SwitchRow label={`Also delete what this computer sent to ${server}`} description="Copies your other devices already have stay there." checked={erase} disabled={busy} onChange={setErase}/>
    {unreachable && <Notice kind="caution" title={`${server} cannot be reached.`}>Remove this computer on {server} yourself afterwards, under Settings, Devices.</Notice>}
    <Problem>{error}</Problem>
  </Modal>;
}

function CurrentProfile({ name }) {
  const { shared, servers } = useDevices(), [dialog, open] = useState(''), stored = Boolean(shared.origin), server = stored ? serverName(servers, shared.origin) : '', Icon = stored ? Cloud : HardDrive;
  return <section className="device-card" aria-label={`Profile ${name}`}>
    <header><Badge name={name}/><div><h2>{name}</h2><small>Open now</small></div>
      <Button variant="outline" size="sm" onClick={() => open(stored ? 'stop' : 'store')}>{stored ? <CloudOff aria-hidden="true"/> : <Cloud aria-hidden="true"/>}{stored ? 'Stop storing it there' : 'Store this profile on a server'}</Button></header>
    <dl className="device-facts">
      <dt>Stored</dt><dd><Icon className="inline size-4 align-[-3px]" aria-hidden="true"/> {place(servers, shared.origin)}</dd>
      {stored && <><dt>Status</dt><dd role="status" className={shared.state === 'problem' ? 'error' : undefined}>{stateText(shared, server)}</dd>
        <dt>Open on</dt><dd>{shared.openOn?.length ? shared.openOn.map(item => item.id === shared.device ? `${item.name} (this computer)` : `${item.name} · ${item.online ? 'open now' : lastSeen(item.seen)}`).map(text => <div key={text}>{text}</div>) : 'This computer'}</dd></>}
    </dl>
    {!stored && <p className="muted device-card-note">Nothing in it leaves this computer, except chats you choose to run on a server.</p>}
    {dialog === 'store' && <JoinServer use="profile" onClose={() => open('')}/>}
    {dialog === 'stop' && <StopStoring server={server} onClose={() => open('')}/>}
  </section>;
}

export function Profiles() {
  const { profiles, servers, server } = useDevices(), current = profileName() ?? profiles.find(profile => profile.current)?.name ?? 'This profile', others = profiles.filter(profile => !profile.current);
  return <SettingsLayout title="Profiles" description={`${profileMeaning} Where a chat runs is a separate choice, under Devices.`} actions={canSwitchProfiles() && !server && <Button variant="outline" size="sm" onClick={() => showProfiles()}>Switch, add, rename or delete</Button>}>
    {server ? <Notice kind="note" title={`You are looking at ${server.name} itself.`}>Your own profiles are listed in the dispatch app on your computer.</Notice> : <>
      <CurrentProfile name={current}/>
      {others.length > 0 && <section className="panel" aria-label="Other profiles"><h2>Other profiles on this computer</h2><ul className="device-list">{others.map(profile => <li key={profile.id} className="device-row"><Badge name={profile.name}/><span><strong>{profile.name}</strong><small>{place(servers, profile.stored)}</small></span></li>)}</ul></section>}
    </>}
  </SettingsLayout>;
}
