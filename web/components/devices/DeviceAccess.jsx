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
const list = names => new Intl.ListFormat('en').format(names);
const accessText = ({ access, profiles = [] }) => access === 'full' ? 'Full access in a browser' : [profiles.length && `Opens ${list(profiles)}`, access.includes('read') && 'Reads chats', access.includes('run') && 'Runs chats here', access.includes('manage') && 'Manages this device'].filter(Boolean).join(' · ');

// One list of switches wherever a device is allowed something: each shared profile, running chats, managing.
export function PermissionSwitches({ profiles, chosen, setChosen, disabled }) {
  const toggle = id => on => setChosen(on ? [...chosen, id] : chosen.filter(item => item !== id));
  const rows = [...profiles.map(profile => [profile.id, `Open ${profile.name}`, profile.detail]), ...Object.entries(permissionText).map(([id, [label, description]]) => [id, label, description])];
  return <div className="permission-list">{rows.map(([id, label, description]) => <SwitchRow key={id} label={label} description={description} checked={chosen.includes(id)} disabled={disabled} onChange={toggle(id)}/>)}</div>;
}

export function Invite({ invite }) {
  const until = new Date(invite.expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <div className="invite">
    {invite.link && <Qr text={invite.link} label="One-time link as a QR code"/>}
    <div className="invite-text">
      {invite.link ? <p>Scan this with the phone, or open the link on the device. It gives full access, so use it only for your own.</p> : <p>On the other computer, open dispatch and connect to this address with this code. During its setup, choose “Yes, connect to it”. Later, it is in Settings, Devices.</p>}
      <dl><dt>{invite.link ? 'Link' : 'Address'}</dt><dd><code>{invite.link ?? invite.origin}</code></dd><dt>Code</dt><dd><code>{invite.code}</code></dd></dl>
      <small className="muted">Works once, until {until}. A new one replaces it.</small>
    </div>
  </div>;
}

function AddDevice({ server, profiles, call, onClose }) {
  const [computer, setComputer] = useState(false), [chosen, setChosen] = useState(['run']), [invite, setInvite] = useState(null), { busy, error, perform } = useAction();
  const make = () => perform(async () => setInvite(await call('pair', { access: computer ? chosen : 'full' })));
  return <Modal title={`Add a device to ${server}`} onClose={onClose} footer={invite ? <Button onClick={onClose}>Done</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy || computer && !chosen.length} onClick={make}>{computer ? 'Make a code' : 'Make a link'}</Button></>}>
    {invite ? <Invite invite={invite}/> : <div className="device-form">
      <p>You rarely need this. Choose Connect a device on the other computer, or open this address on your phone, and a request appears here.</p>
      <SwitchRow label="It is a computer with the dispatch app" description={computer ? 'Choose what it may do.' : 'Off: a phone or browser, which sees this device’s own screen with full access.'} checked={computer} onChange={setComputer}/>
      {computer && <PermissionSwitches profiles={profiles} chosen={chosen} setChosen={setChosen}/>}
    </div>}
    <Problem>{error}</Problem>
  </Modal>;
}

function EditDevice({ device, profiles, call, onClose, reload }) {
  const [name, setName] = useState(device.name), [chosen, setChosen] = useState(device.access), { busy, error, perform } = useAction(), computer = device.kind === 'computer';
  const save = event => { event.preventDefault(); perform(async () => {
    if (name.trim() !== device.name) await call('rename', { id: device.id, name: name.trim() });
    if (computer && chosen.join() !== device.access.join()) await call('access', { id: device.id, access: chosen });
    await reload(); onClose();
  }); };
  return <Modal title={device.name} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-device" disabled={busy || !name.trim() || computer && !chosen.length}>Save</Button></>}>
    <form id="edit-device" className="device-form" onSubmit={save}><label>Name<Input value={name} maxLength={60} onChange={event => setName(event.target.value)}/></label>
      {computer && <PermissionSwitches profiles={profiles} chosen={chosen} setChosen={setChosen}/>}<Problem>{error}</Problem></form>
  </Modal>;
}

function RemoveDevice({ device, server, call, onClose, reload }) {
  const { busy, error, perform } = useAction();
  return <Modal title={`Remove ${device.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={() => perform(async () => { await call('revoke', { id: device.id }); await reload(); onClose(); })}>Remove</Button></>}>
    <p>It loses access to {server} at once, and chats it is running there stop. What it already sent stays.</p><Problem>{error}</Problem>
  </Modal>;
}

function DeviceLabel({ device }) {
  const Icon = device.kind === 'browser' ? Globe : Laptop;
  return <><Icon aria-hidden="true"/><span><strong>{device.name}</strong><small>{accessText(device)}</small></span></>;
}

function DeviceRow({ device, onEdit, onRemove }) {
  return <li className="device-row"><DeviceLabel device={device}/><small>{lastSeen(device.seen)}</small>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Options for ${device.name}`} title="Options"><Ellipsis aria-hidden="true"/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end"><DropdownMenuItem onSelect={onEdit}>{device.kind === 'computer' ? <ShieldCheck aria-hidden="true"/> : <Pencil aria-hidden="true"/>}{device.kind === 'computer' ? 'Name and access' : 'Rename'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRemove}><Trash2 aria-hidden="true"/>Remove</DropdownMenuItem></DropdownMenuContent></DropdownMenu></li>;
}

function useAllowed(origin) {
  const [devices, setDevices] = useState(null), { error, perform } = useAction();
  const call = (action, more) => api('/api/devices/manage', { origin, action, ...more }), load = async () => setDevices(await call('devices'));
  useEffect(() => { perform(load); const again = () => load().catch(() => {}); window.addEventListener('dispatch-refresh', again); return () => window.removeEventListener('dispatch-refresh', again); }, [origin]);
  return { devices, error, call, load };
}

export function ConnectedDevices() {
  const { devices, error } = useAllowed();
  return <><Problem>{error}</Problem>{devices?.length > 0 && <section aria-label="Connected"><h3 className="device-subtitle">Connected</h3><ul className="device-list">{devices.map(device => <li key={device.id} className="device-row"><DeviceLabel device={device}/></li>)}</ul></section>}</>;
}

// Everyone who may use one device.
export function DeviceAccess({ origin, device: server, profiles }) {
  const { devices, error, call, load } = useAllowed(origin), [dialog, setDialog] = useState(null), controls = useListControls(sorts);
  const rows = filterSort(devices ?? [], { query: controls.query, compare: controls.compare, matches: (device, query) => textMatches([device.name], query) }), page = usePage(rows, 8, controls.query + controls.sort), close = () => setDialog(null);
  return <section className="panel" aria-label={`Devices that can use ${server}`}>
    <div className="device-heading"><div><h2>Who can use {server}</h2><p className="muted">Each opens only the profiles you choose for it.</p></div><Button variant="outline" size="sm" onClick={() => setDialog({ kind: 'add' })}><Plus aria-hidden="true"/>Add a device</Button></div>
    {devices?.length > 5 && <ListControls controls={controls} sorts={sorts} searchLabel="Search devices"/>}
    {devices && !devices.length && <Notice kind="note" title="Nothing is connected yet.">Add the first device to use {server} from it.</Notice>}
    <ul className="device-list">{page.items.map(device => <DeviceRow key={device.id} device={device} onEdit={() => setDialog({ kind: 'edit', device })} onRemove={() => setDialog({ kind: 'remove', device })}/>)}</ul>
    <Pager paged={page}/><Problem>{error}</Problem>
    {dialog?.kind === 'add' && <AddDevice server={server} profiles={profiles} call={call} onClose={() => { close(); load().catch(() => {}); }}/>}
    {dialog?.kind === 'edit' && <EditDevice device={dialog.device} profiles={profiles} call={call} reload={load} onClose={close}/>}
    {dialog?.kind === 'remove' && <RemoveDevice device={dialog.device} server={server} call={call} reload={load} onClose={close}/>}
  </section>;
}
