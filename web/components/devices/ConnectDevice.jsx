import { useEffect, useRef, useState } from 'react';
import { ChevronRight, CircleUserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { DeviceIcon } from './DeviceIcon';
import { accountText, hostOf, openProfile, refresh, runLimits, useDevices } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

function Nearby({ items, looking, busy, onChoose }) {
  if (looking && !items.length) return <p className="muted" role="status">Looking for your devices…</p>;
  if (!items.length) return <Notice kind="note" title="No other dispatch found on your network.">Turn on “Let my other devices use this one” on the other computer, or enter its address below.</Notice>;
  return <ul className="device-list" aria-label="Found on your network">{items.map(item => <li key={item.origin}>
    <Button variant="ghost" className="device-choice" disabled={busy} onClick={() => onChoose({ origin: item.origin })}><DeviceIcon device={item}/><span><strong>{item.name}</strong><small>{hostOf(item.origin)}</small></span><ChevronRight aria-hidden="true"/></Button></li>)}</ul>;
}

function Choose({ busy, typing, type, onChoose }) {
  const { nearby } = useDevices(), [withCode, useCode] = useState(false), [looking, look] = useState(true);
  useEffect(() => { api('/api/devices/nearby', {}).then(refresh, () => {}).finally(() => look(false)); }, []);
  const submit = event => { event.preventDefault(); const { address, code } = Object.fromEntries(new FormData(event.currentTarget)); onChoose({ origin: address.trim(), ...(code && { code: code.trim() }) }); };
  return <>
    <p>Pick another computer running dispatch. Connecting copies nothing and runs nothing by itself.</p>
    <Nearby items={nearby} looking={looking} busy={busy} onChoose={onChoose}/>
    {!typing ? <Button variant="ghost" size="sm" className="self-start" onClick={() => type(true)}>Enter an address instead</Button>
      : <form id="connect-address" className="device-form" onSubmit={submit}>
        <label>Address<Input name="address" type="url" required autoFocus placeholder="https://your-private-host" autoComplete="off" spellCheck={false}/></label>
        {withCode ? <label>One-time code<Input name="code" type="password" required maxLength={64} autoComplete="one-time-code" spellCheck={false}/></label>
          : <Button variant="ghost" size="sm" type="button" className="justify-self-start" onClick={() => useCode(true)}>I have a one-time code</Button>}
      </form>}
  </>;
}

const Waiting = ({ joining }) => <div className="join-waiting">
  <p><strong>{joining.device}</strong> now shows a request from <strong>{joining.name}</strong>, and so does every device that manages it. Approve it there if it has this number.</p>
  <output className="join-number" aria-label="Matching number">{joining.number}</output>
  <p className="muted" role="status">Waiting. This window continues by itself.</p>
</div>;

function Offer({ device, onOpen }) {
  return <>
    <section aria-label="Profiles on it"><h3 className="device-subtitle">Profiles you can open</h3>
      {device.profiles.length ? <ul className="device-list">{device.profiles.map(profile => <li key={profile.id} className="device-row"><CircleUserRound aria-hidden="true"/><span><strong>{profile.name}</strong><small>{profile.detail}</small></span>
        <Button variant="outline" size="sm" onClick={() => onOpen(profile)}>Open</Button></li>)}</ul> : <p className="muted">It shares no profile with you.</p>}</section>
    <section aria-label="Running chats"><h3 className="device-subtitle">Running chats</h3>
      <p className="device-inline"><DeviceIcon device={device}/>{device.runs === 'off' ? `${device.name} does not run chats for other devices.` : <span>You can now choose <strong>{device.name}</strong> beside the message box, in any profile. <small className="muted">{accountText(device)} · {runLimits[device.runs].toLowerCase()}</small></span>}</p></section>
  </>;
}

const ended = { declined: 'The request was declined.', expired: 'The request expired.' };

export function ConnectDevice({ onClose, onOpened }) {
  const { joining } = useDevices(), { busy, error, perform } = useAction(), seen = useRef(false), state = joining?.state, [typing, type] = useState(false);
  const act = action => perform(async () => { await api('/api/devices/joining', { action }); refresh(); });
  const connect = target => perform(async () => { await api('/api/devices/join', target); refresh(); });
  const finish = () => { onClose(); if (joining) act('done'); };
  const open = profile => perform(async () => { await openProfile(joining.device.origin, profile.id); finish(); onOpened?.(); });
  useEffect(() => { if (joining) seen.current = true; else if (seen.current) onClose(); }, [joining]);
  const footer = state === 'waiting' ? <Button variant="ghost" onClick={() => act('cancel')}>Cancel request</Button> : state === 'connected' ? <Button onClick={finish}>Done</Button>
    : <><Button variant="ghost" onClick={onClose}>Cancel</Button>{typing && <Button type="submit" form="connect-address" disabled={busy}>Connect</Button>}</>;
  return <Modal title={state === 'waiting' ? `Approve on ${joining.device}` : state === 'connected' ? `Connected to ${joining.device.name}` : 'Connect a device'} onClose={state === 'connected' ? finish : onClose} footer={footer}>
    {ended[state] && <Problem>{ended[state]} You can ask again.</Problem>}
    {state === 'waiting' ? <Waiting joining={joining}/> : state === 'connected' ? <Offer device={joining.device} onOpen={open}/> : <Choose busy={busy} typing={typing} type={type} onChoose={connect}/>}
    <Problem>{error}</Problem>
  </Modal>;
}
