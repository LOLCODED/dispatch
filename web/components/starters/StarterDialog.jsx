import { SkeletonLines } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Checkbox } from '@/components/Checkbox';
import { TurnOn } from '@/components/TurnOn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { openScreen, refresh, runsChats, useDevices } from '@/lib/devices';
import { draftChat, onOpenStarter } from '@/lib/starters';
import { frameOf } from '@/lib/there.mjs';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';

function HostChoice({ host, checked, busy, onChange }) {
  return <div className="starter-host"><Checkbox checked={checked} disabled={busy} onChange={onChange}>Also create the private repository</Checkbox><small className="muted">On {host.name}, set up like {host.like}</small></div>;
}

function StarterForm({ starter, server, action, values, setValues, onMade, onAllowed }) {
  const { busy, error, perform } = action, at = path => server ? frameOf(server.origin, path) : path;
  const change = key => event => setValues({ ...values, [key]: event.target.value }), offered = starter.host, turnOn = { busy, perform, at, onDone: onAllowed };
  const create = event => {
    event.preventDefault();
    const input = { ...values, connector: starter.id, confirmed: true };
    perform(async () => { onMade(await (server ? api('/api/devices/made', { ...input, action: 'create', origin: server.origin }) : api('/api/starters', input))); refresh(); });
  };
  return <form id="starter-form" className="grid gap-4" onSubmit={create}>
    {!starter.permitted && <TurnOn {...turnOn} connector={starter.id} action={starter.action} label={starter.actionLabel}/>}
    <label className="grid gap-1.5 font-medium">Name<Input autoFocus required value={values.name} maxLength={60} disabled={busy} onChange={change('name')}/></label>
    <label className="grid gap-1.5 font-medium">Idea<Textarea rows={3} value={values.idea} maxLength={4000} disabled={busy} placeholder={starter.example ?? 'Optional'} onChange={change('idea')}/></label>
    <label className="grid gap-1.5 font-medium">{server ? `In folder on ${server.name}` : 'In folder'}<Input required value={values.folder} disabled={busy} spellCheck={false} onChange={change('folder')}/></label>
    {offered && <HostChoice host={offered} checked={values.host} busy={busy} onChange={ticked => setValues({ ...values, host: ticked })}/>}
    {values.host && offered && !offered.permitted && <TurnOn {...turnOn} connector={offered.id} action={offered.action} label={offered.label}/>}
    <Problem>{error}</Problem>
  </form>;
}

const about = ({ description, turnsOn }) => [description, turnsOn.length > 0 && `Turns on ${turnsOn.join(', ')}.`].filter(Boolean).join(' ') || undefined;
const titleOf = (label, server) => server ? `${label} on ${server.name}` : label;

function StarterModal({ starter, server, onAllowed, onClose }) {
  const { state } = useWorkspace(), { made: there } = useDevices(), action = useAction(), [made, setMade] = useState(null);
  const [values, setValues] = useState({ name: '', idea: '', folder: starter.folder, host: false }), allowed = starter.permitted && (!values.host || starter.host?.permitted);
  const known = made && [...state.projects, ...there].some(({ id }) => id === made.project.id);
  useEffect(() => { if (known) { draftChat(made); onClose(); } }, [known]);
  const busy = action.busy || Boolean(made);
  return <Modal title={titleOf(starter.label, server)} description={about(starter)} persistent={busy} onClose={() => { if (!busy) onClose(); }}
    footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" form="starter-form" disabled={busy || !allowed}>{busy ? 'Creating…' : 'Create'}</Button></>}>
    <StarterForm starter={starter} server={server} action={{ ...action, busy }} values={values} setValues={setValues} onMade={setMade} onAllowed={onAllowed}/>
  </Modal>;
}

// A device that runs no chats for this computer could make it, but nobody could work on it from here.
function OnlyThere({ label, server, onClose }) {
  const { busy, error, perform } = useAction(), open = () => perform(async () => { await openScreen(server, 'starter'); onClose(); });
  return <Modal title={titleOf(label, server)} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={open}>Open {server.name}</Button></>}>
    <Notice kind="caution" title={`${server.name} does not run chats for this computer`}>You can make it on {server.name}’s own screen and work on it there.</Notice><Problem>{error}</Problem>
  </Modal>;
}

function StarterThere({ id, label, server, onClose }) {
  const [starter, setStarter] = useState(null), { busy, error, perform } = useAction();
  const read = () => perform(async () => {
    const found = (await api(frameOf(server.origin, '/api/workspace'))).starters?.find(item => item.id === id);
    if (!found) throw new Error(`${server.name} cannot start this any more.`);
    setStarter(found);
  });
  useEffect(() => { read(); }, []);
  if (starter) return <StarterModal starter={starter} server={server} onAllowed={read} onClose={onClose}/>;
  return <Modal title={titleOf(label, server)} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Cancel</Button>}>
    {error ? <Notice kind="problem" actions={<NoticeAction kind="problem" disabled={busy} onClick={read}>Try again</NoticeAction>}>{error}</Notice> : <SkeletonLines label={`Asking ${server.name}`} lines={4}/>}
  </Modal>;
}

// A link from another device or the search box asks for it with ?new=<id>, or ?new=1 for the only one.
function useAsked(open) {
  useEffect(() => {
    const read = () => {
      const url = new URL(location.href), asked = url.searchParams.get('new');
      if (!asked || url.pathname !== '/') return;
      url.searchParams.delete('new'); history.replaceState(history.state, '', url); open(asked);
    };
    read(); window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
}

export function StarterDialog() {
  const { state } = useWorkspace(), { servers } = useDevices(), [asked, open] = useState(null), starters = state.starters ?? [], close = () => open(null);
  useEffect(() => onOpenStarter(open), []);
  useAsked(id => open({ id }));
  if (!asked) return null;
  const { id, origin } = asked, server = origin && servers.find(item => item.origin === origin);
  if (server) {
    const Dialog = runsChats(server) ? StarterThere : OnlyThere;
    return <Dialog key={origin + id} id={id} label={server.connections?.find(item => item.id === id)?.starter ?? 'Start'} server={server} onClose={close}/>;
  }
  const starter = !origin && (starters.find(item => item.id === id) ?? (id === '1' ? starters[0] : null));
  return starter ? <StarterModal key={id} starter={starter} onClose={close}/> : null;
}
