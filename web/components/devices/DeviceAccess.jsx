import { useEffect, useState } from 'react';
import { Ellipsis, Globe, Laptop, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { SwitchRow } from '@/components/Switch';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { Qr } from '@/components/ui/qr';
import { lastSeen, permissionText } from '@/lib/devices';
import { byText, descending, filterSort, textMatches } from '@/lib/list-view.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const sorts = [{ value: 'seen', label: 'Last seen', compare: descending(device => device.seen ?? 0) }, { value: 'name', label: 'Name', compare: byText(device => device.name) }];
const short = { profile: 'Opens the stored profile', run: 'Runs chats here', manage: 'Manages devices' };
const accessText = access => access === 'full' ? 'Full access in a browser' : access.map(item => short[item]).join(' · ');
const permissions = Object.keys(permissionText);

function PermissionSwitches({ chosen, setChosen }) {
  return <div className="permission-list">{permissions.map(id => <SwitchRow key={id} label={permissionText[id][0]} description={permissionText[id][1]} checked={chosen.includes(id)} onChange={on => setChosen(on ? permissions.filter(item => item === id || chosen.includes(item)) : chosen.filter(item => item !== id))}/>)}</div>;
}

function Invite({ invite }) {
  const until = new Date(invite.expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <div className="invite">
    {invite.link && <Qr text={invite.link} label="One-time link as a QR code"/>}
    <div className="invite-text">
      {invite.link ? <p>Scan this with the phone, or open the link on the device. It gives full access, so use it only for your own.</p> : <p>On the other computer, open Settings, Devices, Add a server. Enter this address and code.</p>}
      <dl><dt>{invite.link ? 'Link' : 'Address'}</dt><dd><code>{invite.link ?? invite.origin}</code></dd><dt>Code</dt><dd><code>{invite.code}</code></dd></dl>
      <small className="muted">Works once, until {until}. A new one replaces it.</small>
    </div>
  </div>;
}

function AddDevice({ server, call, onClose }) {
  const [computer, setComputer] = useState(false), [chosen, setChosen] = useState(['profile']), [invite, setInvite] = useState(null), { busy, error, perform } = useAction();
  const make = () => perform(async () => setInvite(await call('pair', { access: computer ? chosen : 'full' })));
  return <Modal title={`Add a device to ${server}`} onClose={onClose} footer={invite ? <Button onClick={onClose}>Done</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy || computer && !chosen.length} onClick={make}>{computer ? 'Make a code' : 'Make a link'}</Button></>}>
    {invite ? <Invite invite={invite}/> : <div className="device-form">
      <p>Often you need nothing from here: open {server}’s address on the new device, or add the server there, and approve the request that appears on this screen.</p>
      <SwitchRow label="It is a computer with the dispatch app" description={computer ? 'Choose what it may do.' : 'Off: a phone or browser, which sees this server’s own screen with full access.'} checked={computer} onChange={setComputer}/>
      {computer && <PermissionSwitches chosen={chosen} setChosen={setChosen}/>}
    </div>}
    <Problem>{error}</Problem>
  </Modal>;
}

function EditDevice({ device, call, onClose, reload }) {
  const [name, setName] = useState(device.name), [chosen, setChosen] = useState(device.access), { busy, error, perform } = useAction(), computer = device.kind === 'computer';
  const save = event => { event.preventDefault(); perform(async () => {
    if (name.trim() !== device.name) await call('rename', { id: device.id, name: name.trim() });
    if (computer && chosen.join() !== device.access.join()) await call('access', { id: device.id, access: chosen });
    await reload(); onClose();
  }); };
  return <Modal title={device.name} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-device" disabled={busy || !name.trim() || computer && !chosen.length}>Save</Button></>}>
    <form id="edit-device" className="device-form" onSubmit={save}><label>Name<Input value={name} maxLength={60} onChange={event => setName(event.target.value)}/></label>
      {computer && <PermissionSwitches chosen={chosen} setChosen={setChosen}/>}<Problem>{error}</Problem></form>
  </Modal>;
}

function RemoveDevice({ device, server, call, onClose, reload }) {
  const { busy, error, perform } = useAction();
  return <Modal title={`Remove ${device.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={() => perform(async () => { await call('revoke', { id: device.id }); await reload(); onClose(); })}>Remove</Button></>}>
    <p>It loses access to {server} at once, and chats it is running there stop. What it already sent stays.</p><Problem>{error}</Problem>
  </Modal>;
}

function DeviceRow({ device, onEdit, onRemove }) {
  const Icon = device.kind === 'browser' ? Globe : Laptop;
  return <li className="device-row"><Icon aria-hidden="true"/><span><strong>{device.name}</strong><small>{accessText(device.access)}</small></span><small>{lastSeen(device.seen)}</small>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Options for ${device.name}`} title="Options"><Ellipsis aria-hidden="true"/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end"><DropdownMenuItem onSelect={onEdit}>{device.kind === 'computer' ? <ShieldCheck aria-hidden="true"/> : <Pencil aria-hidden="true"/>}{device.kind === 'computer' ? 'Name and access' : 'Rename'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRemove}><Trash2 aria-hidden="true"/>Remove</DropdownMenuItem></DropdownMenuContent></DropdownMenu></li>;
}

// Everyone who may use one server: on the server's own screen, or from a computer allowed to manage it.
export function DeviceAccess({ origin, server }) {
  const [devices, setDevices] = useState(null), [dialog, setDialog] = useState(null), { error, perform } = useAction(), controls = useListControls(sorts);
  const call = (action, more) => api('/api/devices/manage', { origin, action, ...more }), load = async () => setDevices(await call('devices'));
  useEffect(() => { perform(load); const again = () => load().catch(() => {}); window.addEventListener('dispatch-refresh', again); return () => window.removeEventListener('dispatch-refresh', again); }, [origin]);
  const rows = filterSort(devices ?? [], { query: controls.query, compare: controls.compare, matches: (device, query) => textMatches([device.name], query) }), page = usePage(rows, 8, controls.query + controls.sort), close = () => setDialog(null);
  return <section className="panel" aria-label={`Devices that can use ${server}`}>
    <div className="device-heading"><div><h2>Who can use {server}</h2><p className="muted">Your phones, browsers and computers, and what each may do.</p></div><Button variant="outline" size="sm" onClick={() => setDialog({ kind: 'add' })}><Plus aria-hidden="true"/>Add a device</Button></div>
    {devices?.length > 5 && <ListControls controls={controls} sorts={sorts} searchLabel="Search devices"/>}
    {devices && !devices.length && <Notice kind="note" title="Nothing is connected yet.">Add the first device to use {server} from it.</Notice>}
    <ul className="device-list">{page.items.map(device => <DeviceRow key={device.id} device={device} onEdit={() => setDialog({ kind: 'edit', device })} onRemove={() => setDialog({ kind: 'remove', device })}/>)}</ul>
    <Pager paged={page}/><Problem>{error}</Problem>
    {dialog?.kind === 'add' && <AddDevice server={server} call={call} onClose={() => { close(); load().catch(() => {}); }}/>}
    {dialog?.kind === 'edit' && <EditDevice device={dialog.device} call={call} reload={load} onClose={close}/>}
    {dialog?.kind === 'remove' && <RemoveDevice device={dialog.device} server={server} call={call} reload={load} onClose={close}/>}
  </section>;
}
