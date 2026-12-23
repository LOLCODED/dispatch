import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { PermissionSwitches } from './DeviceAccess';
import { refresh, useDevices } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const manage = (ask, action, more) => api('/api/devices/manage', { origin: ask.origin, action, id: ask.id, ...more });
const wished = ({ kind, server }) => kind === 'browser' ? `open ${server} in its browser` : `connect to ${server}`;

function Permissions({ ask, chosen, setChosen, disabled }) {
  if (ask.kind === 'browser') return <Notice kind="caution" title="A browser gets full access.">It shows {ask.server} itself: its chats, repositories, settings and terminals. Approve only your own device.</Notice>;
  return <section aria-label="What it may do"><h3 className="device-subtitle">What it may do</h3><PermissionSwitches profiles={ask.profiles} chosen={chosen} setChosen={setChosen} disabled={disabled}/></section>;
}

// Managing starts off, so approving in a hurry never hands over the device itself.
function Approve({ ask, onClose }) {
  const [chosen, setChosen] = useState([...(ask.profiles ?? []).map(profile => profile.id), 'run']), { busy, error, perform } = useAction(), browser = ask.kind === 'browser';
  const answer = (action, more) => perform(async () => { await manage(ask, action, more); refresh(); onClose(); });
  return <Modal title={`Approve ${ask.name}?`} onClose={onClose} footer={<><Button variant="ghost" disabled={busy} onClick={() => answer('decline')}>Decline</Button><Button disabled={busy || !browser && !chosen.length} onClick={() => answer('approve', { access: browser ? 'full' : chosen })}>Approve</Button></>}>
    <div className="join-waiting"><p>It must show this same number right now. If it does not, decline.</p><output className="join-number" aria-label="Matching number">{ask.number}</output></div>
    <Permissions ask={ask} chosen={chosen} setChosen={setChosen} disabled={busy}/>
    <Problem>{error}</Problem>
  </Modal>;
}

export function JoinRequests() {
  const { servers, self, asks } = useDevices(), [open, setOpen] = useState(null), { error, perform } = useAction();
  const waiting = [...asks.map(ask => ({ ...ask, server: self.name, profiles: self.profiles })), ...servers.flatMap(item => item.asks.map(ask => ({ ...ask, origin: item.origin, server: item.name, profiles: item.profiles })))];
  const current = waiting.find(ask => ask.id === open);
  if (!waiting.length) return null;
  return <div className="join-requests">
    {waiting.map(ask => <Notice key={ask.id} kind="decision" title={`${ask.name} asks to ${wished(ask)}.`} actions={<>
      <NoticeAction kind="decision" secondary onClick={() => perform(async () => { await manage(ask, 'decline'); refresh(); })}>Decline</NoticeAction>
      <NoticeAction kind="decision" onClick={() => setOpen(ask.id)}>Review</NoticeAction></>}>Its number is <strong className="join-inline">{ask.number}</strong>. Check that it shows the same.</Notice>)}
    <Problem>{error}</Problem>
    {current && <Approve key={current.id} ask={current} onClose={() => setOpen(null)}/>}
  </div>;
}
