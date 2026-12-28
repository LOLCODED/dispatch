import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { PermissionSwitches } from './DeviceAccess';
import { DeviceCommand } from './DeviceCommand';
import { refresh, useDevices } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const manage = (ask, action, more) => api('/api/devices/manage', { origin: ask.origin, action, id: ask.id, ...more });
const wished = ({ kind, server, wants }) => kind === 'browser' ? `open ${server} in its browser` : !wants ? `connect to ${server}` : `${wants.includes('run') ? 'read and run chats' : 'read the chats'} on ${server}`;

function Permissions({ ask, chosen, setChosen, disabled }) {
  if (ask.kind === 'browser') return <Notice kind="caution" title="A browser gets full access.">It shows {ask.server} itself: its chats, repositories, settings and terminals. Approve only your own device.</Notice>;
  return <section aria-label="What it may do"><h3 className="device-subtitle">What it may do</h3><PermissionSwitches profiles={ask.profiles} chosen={chosen} setChosen={setChosen} disabled={disabled}/></section>;
}

// Managing starts off, and a device that said what it is for gets no more than that, so approving in a hurry hands over little.
function Approve({ ask, onClose, onAnswered }) {
  const [chosen, setChosen] = useState(ask.wants ?? [...(ask.profiles ?? []).map(profile => profile.id), 'run']), { busy, error, perform } = useAction(), browser = ask.kind === 'browser', [answering, setAnswering] = useState('');
  const answer = (action, more) => perform(async () => { setAnswering(action); await manage(ask, action, more); onAnswered(); });
  return <Modal title={`Approve ${ask.name}?`} onClose={onClose} footer={<><Button variant="ghost" disabled={busy} onClick={() => answer('decline')}>{busy && answering === 'decline' ? 'Declining…' : 'Decline'}</Button><Button disabled={busy || !browser && !chosen.length} onClick={() => answer('approve', { access: browser ? 'full' : chosen })}>{busy && answering === 'approve' ? 'Approving…' : 'Approve'}</Button></>}>
    <div className="join-waiting"><p>It must show this same number right now. If it does not, decline.</p><output className="join-number" aria-label="Matching number">{ask.number}</output></div>
    <Permissions ask={ask} chosen={chosen} setChosen={setChosen} disabled={busy}/>
    <Problem>{error}</Problem>
  </Modal>;
}

// An answered request leaves at once, not when the next reading of the list no longer has it.
function Request({ ask, onReview, onAnswered }) {
  const { busy, error, perform } = useAction();
  const decline = () => perform(async () => { await manage(ask, 'decline'); onAnswered(); });
  return <><Notice kind="decision" title={`${ask.name} asks to ${wished(ask)}.`} actions={<>
    <NoticeAction kind="decision" secondary disabled={busy} onClick={decline}>{busy ? 'Declining…' : 'Decline'}</NoticeAction>
    <NoticeAction kind="decision" disabled={busy} onClick={onReview}>Review</NoticeAction></>}>Its number is <strong className="join-inline">{ask.number}</strong>. Check that it shows the same.</Notice>
    <Problem>{error}</Problem></>;
}

// The number comes from dispatch, never from what an agent writes.
function Asking({ joining }) {
  const { busy, error, perform } = useAction(), cancel = () => perform(async () => { await api('/api/devices/joining', { action: 'cancel' }); refresh(); });
  return <><Notice kind="note" title={`Approve this on ${joining.device}.`} actions={<NoticeAction kind="note" secondary disabled={busy} onClick={cancel}>Cancel</NoticeAction>}>Only if it shows this number: <strong className="join-inline">{joining.number}</strong></Notice><Problem>{error}</Problem></>;
}

// From another of the owner's devices, passed on by one that both are connected to. Opening gives it nothing yet: its numbered request follows.
function Call({ call, self, onAnswered }) {
  const { busy, error, perform } = useAction(), [held, setHeld] = useState(null);
  const answer = action => perform(async () => {
    const result = await api('/api/devices/call', { origin: call.origin, id: call.id, action });
    if (result.open === false) setHeld(result); else onAnswered();
  });
  return <><Notice kind="decision" title={`${call.name} asks to connect to ${self.name}.`} actions={<>
    <NoticeAction kind="decision" secondary disabled={busy} onClick={() => answer('decline')}>Decline</NoticeAction>
    <NoticeAction kind="decision" disabled={busy} onClick={() => answer('open')}>{busy ? 'One moment…' : held ? 'Try again' : `Open ${self.name}`}</NoticeAction></>}>
    {held ? <>{held.link ? <>Turn HTTPS on for your network on <a href={held.link} target="_blank" rel="noreferrer">this Tailscale page</a>, then try again.</> : <>Tailscale needs your password here. Run this, then try again.<DeviceCommand command={held.command}/></>}</>
      : `${call.server} passed this on. Opening lets your own devices find ${self.name} on Tailscale. You then approve ${call.name} by its number.`}</Notice>
    <Problem>{error}</Problem></>;
}

// In a corner of the app, or in the page that asks for devices, which then hides the corner.
export function JoinRequests({ inPage = false }) {
  const { servers, self, asks, joining } = useDevices(), [open, setOpen] = useState(null), [answered, setAnswered] = useState([]);
  const all = [...asks.map(ask => ({ ...ask, server: self.name, profiles: self.profiles })), ...servers.flatMap(item => item.asks.map(ask => ({ ...ask, origin: item.origin, server: item.name, profiles: item.profiles })))];
  const calls = servers.flatMap(item => (item.calls ?? []).map(call => ({ ...call, origin: item.origin, server: item.name }))).filter(call => !answered.includes(call.id));
  const waiting = all.filter(ask => !answered.includes(ask.id)), current = waiting.find(ask => ask.id === open);
  const asking = !inPage && joining?.state === 'waiting' && joining.wants ? joining : null;
  const done = id => { setAnswered(ids => [...ids, id]); setOpen(null); refresh(); };
  if (!waiting.length && !calls.length && !inPage && !asking) return null;
  return <div className={inPage ? 'join-here' : 'join-requests'}>
    {!waiting.length && !calls.length && <p className="muted" role="status">Waiting for a device to ask. It shows here by itself.</p>}
    {asking && <Asking joining={asking}/>}
    {calls.map(call => <Call key={call.id} call={call} self={self} onAnswered={() => done(call.id)}/>)}
    {waiting.map(ask => <Request key={ask.id} ask={ask} onReview={() => setOpen(ask.id)} onAnswered={() => done(ask.id)}/>)}
    {current && <Approve key={current.id} ask={current} onClose={() => setOpen(null)} onAnswered={() => done(current.id)}/>}
  </div>;
}
