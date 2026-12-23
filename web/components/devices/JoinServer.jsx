import { useEffect, useRef, useState } from 'react';
import { Server } from 'lucide-react';
import { SwitchRow } from '@/components/Switch';
import { Select } from '@/components/Select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { useChats } from '@/lib/chat-list';
import { hostOf, permissionText, refresh, useDevices } from '@/lib/devices';
import { profileName } from '@/lib/shell.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const elsewhere = 'other';
const copies = count => `Copies ${count === 1 ? 'the 1 chat' : `all ${count} chats`} in this profile, including earlier ones, with its projects, widgets, Home and workflows.`;

// The two uses of a server stay two choices. Whichever one you came for, the other is offered once, off.
const uses = {
  run: { title: 'Add a server', other: 'profile', lead: 'Another computer running dispatch. It keeps working when this one is off. Adding it copies nothing: when you run a chat there, only that chat is sent.',
    offer: count => ['Also store this profile there', `${copies(count)} Your other devices can then open it.`] },
  profile: { title: 'Store this profile on a server', other: 'run', lead: count => `${copies(count)} Your other devices can then open it. Terminals, files and sign-ins stay on this computer.`,
    offer: () => ['Also run chats on this server', 'Adds it as a device. You still choose for each chat where it runs.'] },
};

function JoinForm({ use, address, onSent, id }) {
  const { servers, shared, suggestedName } = useDevices(), { rows } = useChats(), count = rows.filter(row => !row.shared && !row.sent).length;
  const known = use === 'profile' ? servers.filter(server => !server.revoked) : shared.origin && !servers.some(server => server.origin === shared.origin) ? [{ origin: shared.origin, name: hostOf(shared.origin) }] : [];
  const [origin, setOrigin] = useState(address ? elsewhere : known[0]?.origin ?? elsewhere), [both, setBoth] = useState(false), [withCode, setWithCode] = useState(false), { busy, error, perform } = useAction();
  const { lead, offer, other } = uses[use], [label, description] = offer(count), offered = !(other === 'profile' ? shared.origin : servers.some(server => server.origin === origin));
  const submit = event => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    perform(async () => {
      const { joining } = await api('/api/devices/join', { origin: origin === elsewhere ? form.address.trim() : origin, name: form.name?.trim() || shared.name || suggestedName, profile: profileName(), wants: [use, ...(both && offered ? [other] : [])], ...(form.code && { code: form.code }) });
      refresh();
      onSent(Boolean(joining));
    });
  };
  return <form id={id} className="device-form" onSubmit={submit} aria-busy={busy}>
    <p>{typeof lead === 'function' ? lead(count) : lead}</p>
    {!address && known.length > 0 && <label>Server<Select aria-label="Server" icon={Server} value={origin} onChange={event => setOrigin(event.target.value)}>{known.map(server => <option key={server.origin} value={server.origin}>{server.name}</option>)}<option value={elsewhere}>Another server</option></Select></label>}
    {origin === elsewhere && <><label>Server address<Input name="address" type="url" required defaultValue={address} autoFocus={!address} placeholder="https://your-private-host" autoComplete="off" spellCheck={false}/></label>
      <label>Name of this computer<Input name="name" required maxLength={60} defaultValue={suggestedName} autoComplete="off"/></label></>}
    {withCode && <label>Code<Input name="code" type="password" required maxLength={64} autoComplete="one-time-code" spellCheck={false}/></label>}
    {offered && <SwitchRow label={label} description={description} checked={both} disabled={busy} onChange={setBoth}/>}
    <Problem>{error}</Problem>
    {origin === elsewhere && <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setWithCode(!withCode)}>{withCode ? 'Ask for approval instead' : 'Use a code instead'}</Button>}
  </form>;
}

function Waiting({ joining }) {
  return <div className="join-waiting">
    <p>On a device that already manages <strong>{hostOf(joining.origin)}</strong>, dispatch now asks to approve <strong>{joining.name}</strong>. Approve it only if it shows this number.</p>
    <output className="join-number" aria-label="Matching number">{joining.number}</output>
    <p className="muted" role="status">Waiting. Nothing has been sent yet.</p>
  </div>;
}

function Combine({ joining, perform }) {
  const answer = action => perform(async () => { await api('/api/devices/joining', { action }); refresh(); });
  return <Notice kind="decision" title={`${hostOf(joining.origin)} already stores “${joining.stored}”.`} actions={<><NoticeAction kind="decision" secondary onClick={() => answer('cancel')}>Keep them apart</NoticeAction><NoticeAction kind="decision" onClick={() => answer('combine')}>Combine them</NoticeAction></>}>
    A server stores one profile. Combining adds this profile’s {joining.chats} {joining.chats === 1 ? 'chat' : 'chats'} to it, for every device that opens it. To keep work and personal apart, use a second server.</Notice>;
}

const ended = { declined: 'The request was declined.', expired: 'The request expired.' };

function useJoining(onClose) {
  const { joining } = useDevices(), seen = useRef(Boolean(joining));
  useEffect(() => { if (joining) seen.current = true; else if (seen.current) onClose(); }, [joining]);
  return { joining, onSent: waits => { if (!waits) onClose(); } };
}

export function JoinServer({ use, address, onClose }) {
  const { joining, onSent } = useJoining(onClose), { error, perform } = useAction(), stop = action => perform(async () => { await api('/api/devices/joining', { action: 'cancel' }); refresh(); action?.(); });
  const state = joining?.state, form = !joining || ended[state], close = () => joining && state !== 'waiting' ? stop(onClose) : onClose();
  return <Modal title={uses[use].title} onClose={close} footer={form ? <><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" form="join-server">Connect</Button></>
    : state === 'waiting' ? <Button variant="ghost" onClick={() => stop(onClose)}>Cancel request</Button> : state === 'partly' && <Button onClick={() => stop(onClose)}>Done</Button>}>
    {ended[state] && <Problem>{ended[state]} You can ask again.</Problem>}
    {form && <JoinForm use={use} address={address} id="join-server" onSent={onSent}/>}
    {state === 'waiting' && <Waiting joining={joining}/>}
    {state === 'combine' && <Combine joining={joining} perform={perform}/>}
    {state === 'partly' && <Notice kind="caution" title="Connected, with less than you asked for.">Not allowed: {joining.missing.map(item => permissionText[item][0].toLowerCase()).join(', ')}. An owner of the server can change that under Devices.</Notice>}
    <Problem>{error}</Problem>
  </Modal>;
}

