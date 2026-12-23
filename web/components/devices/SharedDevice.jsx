import { useEffect, useState } from 'react';
import { Copy, Settings2 } from 'lucide-react';
import { DeviceAccess } from './DeviceAccess';
import { IconButton } from '@/components/IconButton';
import { Select } from '@/components/Select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, Problem } from '@/components/ui/notice';
import { hostOf, refresh, runLimits, useDevices } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const save = async (key, value) => { await api('/api/settings', { key, value }); refresh(); };

export function Reach({ self, form }) {
  if (!self.command) return <label>Private address<Input name="address" type="url" required form={form} placeholder="https://your-private-host" autoComplete="off" spellCheck={false}/></label>;
  return <><p>Tailscale is running here, so only devices on your own Tailscale network will find this computer. Run this once in a terminal:</p>
    <div className="device-command"><pre className="install-command">{self.command}</pre><IconButton label="Copy the command" icon={Copy} onClick={() => navigator.clipboard.writeText(self.command)}/></div>
    <p className="muted">Its address will be {hostOf(self.suggested)}.</p></>;
}

function TurnOn({ self, onClose }) {
  const { busy, error, perform } = useAction();
  useEffect(() => { perform(async () => { await api('/api/devices/nearby', {}); refresh(); }); }, []);
  const submit = event => { event.preventDefault(); const { address } = Object.fromEntries(new FormData(event.currentTarget)); perform(async () => { await api('/api/devices/share', { on: true, address: address?.trim() || self.suggested }); refresh(); onClose(); }); };
  return <Modal title="Let my other devices use this one" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form="share-device" disabled={busy}>Check and turn on</Button></>}>
    <form id="share-device" className="device-form" onSubmit={submit}>
      <Reach self={self} form="share-device"/>
      <Notice kind="caution" title="Turning this on gives nobody access yet.">You approve each device, and choose which profiles it can open and whether it can run chats. Never put this address on the public internet.</Notice>
      {!self.staysOn && <p className="muted">Other devices reach this computer only while it is awake and dispatch is running.</p>}
      <Problem>{error}</Problem>
    </form>
  </Modal>;
}

function Offers({ self }) {
  const { busy, error, perform } = useAction();
  return <div className="device-runs">
    <div className="setting-row"><div><label htmlFor="runs">Run chats for my other devices</label><p className="muted">They use the agent sign-ins on this device, and never get more access than this.</p></div>
      <Select id="runs" value={self.runs} disabled={busy} onChange={event => perform(() => save('devices.runs', event.target.value))}>{Object.entries(runLimits).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></div>
    <Problem>{error}</Problem>
  </div>;
}

// The same section on every device: what it offers your other devices, and which of them may use it.
export function SharedDevice() {
  const { self } = useDevices(), [setup, open] = useState(false), { busy, error, perform } = useAction(), on = self.reach === 'on';
  const turnOff = () => perform(async () => { await api('/api/devices/share', { on: false }); refresh(); });
  return <section className="panel" aria-label="Use from other devices">
    <div className="device-heading"><div><h2>Let my other devices use this one</h2><p className="muted">{on ? <>On, at <code>{hostOf(self.address)}</code>. Only devices you approved can use it.</> : 'Off. Nothing can connect to this computer. It can still connect to other devices.'}</p></div>
      {on ? !self.staysOn && <Button variant="outline" size="sm" disabled={busy} onClick={turnOff}>Turn off</Button> : <Button variant="outline" size="sm" onClick={() => open(true)}><Settings2 aria-hidden="true"/>Set up</Button>}</div>
    <Problem>{error || on && self.problem}</Problem>
    {on && <Offers self={self}/>}
    {on && <DeviceAccess device={self.name} profiles={self.profiles}/>}
    {setup && <TurnOn self={self} onClose={() => open(false)}/>}
  </section>;
}
