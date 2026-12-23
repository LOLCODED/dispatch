import { useEffect, useState } from 'react';
import { Check, ChevronRight, CircleUserRound, FolderTree, Globe, House, Laptop, Link2, Lock, Power, Server, ShieldAlert, Smartphone } from 'lucide-react';
import { MotionChoice, ThemeChoice } from '@/components/AppearanceChoices';
import { ConnectorList, useConnections } from '@/components/Connections';
import { LayoutPicker } from '@/components/LayoutDemo';
import { ChooseDevice, Waiting, endedJoins } from '@/components/devices/ConnectDevice';
import { ConnectedDevices, Invite } from '@/components/devices/DeviceAccess';
import { JoinRequests } from '@/components/devices/JoinRequests';
import { Reach } from '@/components/devices/SharedDevice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice, Problem } from '@/components/ui/notice';
import { hostOf, refresh, useDevices } from '@/lib/devices';
import { usePreferences } from '@/lib/preferences';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

function Choice({ icon: Icon, title, children, chosen, onClick, disabled }) {
  return <Button variant="outline" className="setup-choice" aria-pressed={chosen} disabled={disabled} onClick={onClick}><Icon aria-hidden="true"/><span><strong>{title}</strong><small>{children}</small></span>{chosen === undefined ? <ChevronRight aria-hidden="true"/> : chosen && <Check aria-hidden="true"/>}</Button>;
}

export function Where({ onFresh, onJoin }) {
  return <div className="setup-choices">
    <Choice icon={Laptop} title="No, start here" onClick={onFresh}>Makes a new profile, kept on this computer.</Choice>
    <Choice icon={Link2} title="Yes, connect to it" onClick={onJoin}>Opens your profiles from that computer or server.</Choice>
  </div>;
}

export function Find({ perform, busy }) {
  const { joining } = useDevices(), [typing, type] = useState(false), [withCode, useCode] = useState(false), state = joining?.state;
  const connect = target => perform(async () => { await api('/api/devices/join', target); refresh(); });
  const cancel = () => perform(async () => { await api('/api/devices/joining', { action: 'cancel' }); refresh(); });
  if (state === 'waiting') return <><Waiting joining={joining} withCode={withCode} useCode={useCode} onConnect={connect}/>
    <div className="welcome-nav"><Button variant="ghost" size="sm" onClick={cancel}>Cancel request</Button>{(withCode || joining.unattended) && <Button type="submit" form="connect-code" disabled={busy}>Connect</Button>}</div></>;
  return <>{endedJoins[state] && <Problem>{endedJoins[state]} You can ask again.</Problem>}
    <ChooseDevice busy={busy} typing={typing} type={type} onChoose={connect}/>
    {typing && <div><Button type="submit" form="connect-address" disabled={busy}>Connect</Button></div>}</>;
}

export function PickProfile({ device, busy, chosen, onChoose, onFresh }) {
  return <div className="setup-choices">
    {device.profiles.map(profile => <Choice key={profile.id} icon={CircleUserRound} title={profile.name} chosen={chosen ? chosen.id === profile.id : undefined} disabled={busy || Boolean(chosen)} onClick={() => onChoose(profile)}>{profile.detail || 'Nothing in it yet'}</Choice>)}
    {!device.profiles.length && <Notice kind="note" title={`${device.name} shares no profile with this computer yet.`}>You can still start a new one here, and run its chats on {device.name} if it allows that.</Notice>}
    {!chosen && <Choice icon={Laptop} title="Start a new one here" disabled={busy} onClick={onFresh}>Kept on this computer. You can open the others later.</Choice>}
  </div>;
}

function Named({ icon: Icon, label, text, children, ...field }) {
  return <div><Icon aria-hidden="true"/><div className="device-form"><label>{label}<Input required maxLength={50} autoComplete="off" {...field}/></label><p>{text}</p>{children}</div></div>;
}

export function Names({ names, setNames, withProfile, server }) {
  const set = key => event => setNames({ ...names, [key]: event.target.value });
  return <div className="setup-names">
    {withProfile && <Named icon={CircleUserRound} label="Profile" value={names.profile} onChange={set('profile')} placeholder="Personal" text="What you work on: its chats, projects, widgets and workflows. Add more later, such as one for work."/>}
    <Named icon={server ? Server : Laptop} label={server ? 'This server' : 'This computer'} value={names.device} onChange={set('device')} text="Where chats run. Your other devices see this name.">
      <label>Whose accounts are signed in on it<Input value={names.account} maxLength={50} placeholder="personal, work" autoComplete="off" onChange={set('account')}/></label></Named>
  </div>;
}

export function Look() {
  const { layout, setLayout } = usePreferences();
  return <><LayoutPicker value={layout} onChange={setLayout}/>
    <div className="welcome-prefs"><span>Theme <ThemeChoice/></span><span>Motion <MotionChoice/></span></div></>;
}

export function Tickets({ perform, busy }) {
  const { connections, toggleConnector } = useConnections(perform);
  return <ConnectorList connections={connections} busy={busy} onToggle={toggleConnector}/>;
}

export function ShareThis({ self, open, setOpen, perform, busy }) {
  useEffect(() => { perform(async () => { await api('/api/devices/nearby', {}); refresh(); }); }, []);
  const submit = event => { event.preventDefault(); const { address } = Object.fromEntries(new FormData(event.currentTarget)); perform(async () => { await api('/api/devices/share', { on: true, address: address?.trim() || self.suggested }); refresh(); }); };
  if (self.reach === 'on') return <Notice kind="result" title={`${self.name} is open to your other devices.`}>Each one asks first, and you approve it here. Its address is {self.address}.</Notice>;
  return <><div className="setup-choices">
    <Choice icon={Lock} title="No, only here" chosen={!open} onClick={() => setOpen(false)}>Nothing can connect. You can change this in Settings, Devices.</Choice>
    <Choice icon={Link2} title="Yes, on my private network" chosen={open} onClick={() => setOpen(true)}>You approve each device and choose what it may do.</Choice></div>
    {open && <form id="setup-share" className="device-form" onSubmit={submit}><Reach self={self} form="setup-share"/><div><Button type="submit" variant="outline" disabled={busy}>Check and turn on</Button></div></form>}</>;
}

const runChoices = [['off', Power, 'Not now', 'Chats run on the computer you are using.'], ['worktrees', FolderTree, 'In separate worktrees', 'Each chat gets its own copy of a repository and can write only there.'],
  ['home', House, 'In the home folder', 'Chats can also write anywhere in this account’s home folder.'], ['full', ShieldAlert, 'With full access', 'Chats can do anything this account can. Best on a machine used for nothing else.']];
export function RunHere({ self, perform, busy }) {
  const choose = value => perform(async () => { await api('/api/settings', { key: 'devices.runs', value }); refresh(); });
  return <div className="setup-choices">{runChoices.map(([value, icon, title, text]) => <Choice key={value} icon={icon} title={title} chosen={self.runs === value} disabled={busy} onClick={() => choose(value)}>{text}</Choice>)}</div>;
}

// The code for a computer lets it open every profile here, run chats and manage this server, as its owner's own would.
function Codes({ self, perform, busy, onBack }) {
  const [invite, setInvite] = useState(null), pair = access => perform(async () => setInvite(await api('/api/devices/manage', { action: 'pair', access })));
  return <>{invite ? <Invite invite={invite}/> : <div className="setup-choices">
    <Choice icon={Laptop} title="A computer" disabled={busy} onClick={() => pair([...self.profiles.map(profile => profile.id), 'run', 'manage'])}>An address and a code for the dispatch app.</Choice>
    <Choice icon={Globe} title="A phone or browser" disabled={busy} onClick={() => pair('full')}>A link and a QR code.</Choice></div>}
    <div><Button variant="ghost" size="sm" onClick={invite ? () => setInvite(null) : onBack}>{invite ? 'Connect something else' : 'Approve by number instead'}</Button></div></>;
}

const HowTo = ({ icon: Icon, title, children }) => <li><Icon aria-hidden="true"/><span><strong>{title}</strong><small>{children}</small></span></li>;

export function Invites({ self, perform, busy }) {
  const [codes, useCodes] = useState(false), address = <strong>{hostOf(self.address)}</strong>;
  if (codes) return <Codes self={self} perform={perform} busy={busy} onBack={() => useCodes(false)}/>;
  return <>
    <ul className="setup-how">
      <HowTo icon={Laptop} title="On a computer">Open dispatch, choose “Yes, connect to it”, then {self.name}. If it is not listed, enter {address}.</HowTo>
      <HowTo icon={Smartphone} title="On a phone">Open {address} in its browser and ask to join.</HowTo>
    </ul>
    <JoinRequests inPage/><ConnectedDevices/>
    <div><Button variant="ghost" size="sm" onClick={() => useCodes(true)}>Use a code instead</Button></div>
  </>;
}
