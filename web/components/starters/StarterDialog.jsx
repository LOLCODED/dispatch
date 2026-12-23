import { useEffect, useState } from 'react';
import { Checkbox } from '@/components/Checkbox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { draftChat, onOpenStarter } from '@/lib/starters';
import { useAction } from '@/lib/use-action';
import { api, useWorkspace } from '@/lib/workspace';

const refresh = () => window.dispatchEvent(new Event('dispatch-refresh'));

function TurnOn({ connector, action, label, busy, perform }) {
  const allow = () => perform(async () => { await api('/api/connectors', { id: connector, actions: { [action]: true } }); refresh(); });
  return <Notice kind="caution" title={`${label} is turned off`} actions={<NoticeAction kind="caution" disabled={busy} onClick={allow}>Turn on</NoticeAction>}/>;
}

const host = starter => `On ${starter.host.name}, with the same settings and switches as ${starter.host.like}. dispatch pushes the first commit.`;

function StarterForm({ starter, action, values, setValues, onMade }) {
  const { busy, error, perform } = action;
  const change = key => event => setValues({ ...values, [key]: event.target.value }), offered = starter.host;
  const create = event => {
    event.preventDefault();
    perform(async () => { onMade(await api('/api/starters', { ...values, connector: starter.id, confirmed: true })); refresh(); });
  };
  return <form id="starter-form" className="grid gap-4" onSubmit={create}>
    {!starter.permitted && <TurnOn connector={starter.id} action={starter.action} label={starter.actionLabel} busy={busy} perform={perform}/>}
    <label className="grid gap-1.5 font-medium">Name<Input autoFocus required value={values.name} maxLength={60} disabled={busy} onChange={change('name')}/></label>
    <label className="grid gap-1.5 font-medium">Idea<Textarea rows={3} value={values.idea} maxLength={4000} disabled={busy} placeholder={starter.example ?? 'Optional'} onChange={change('idea')}/></label>
    <label className="grid gap-1.5 font-medium">In folder<Input required value={values.folder} disabled={busy} spellCheck={false} onChange={change('folder')}/></label>
    {offered && <div className="grid gap-1.5"><Checkbox checked={values.host} disabled={busy} onChange={ticked => setValues({ ...values, host: ticked })}>Also create the private repository</Checkbox><small className="muted">{host(starter)}</small></div>}
    {values.host && !offered.permitted && <TurnOn connector={offered.id} action={offered.action} label={offered.label} busy={busy} perform={perform}/>}
    {starter.turnsOn.length > 0 && <p className="muted">Turns on in {starter.connector} for this repository: {starter.turnsOn.join(', ')}.</p>}
    <Problem>{error}</Problem>
  </form>;
}

const Made = ({ made }) => <Notice kind="caution" title={`${made.project.name} is ready, but its repository is not`}>{made.problem}</Notice>;

function StarterModal({ starter, onClose }) {
  const { state } = useWorkspace(), action = useAction(), [made, setMade] = useState(null), [asked, ask] = useState(false);
  const [values, setValues] = useState({ name: '', idea: '', folder: starter.folder, host: false }), allowed = starter.permitted && (!values.host || starter.host?.permitted);
  const known = made && state.projects.some(project => project.id === made.project.id), opening = made && (asked || !made.problem);
  useEffect(() => { if (opening && known) { draftChat(made); onClose(); } }, [opening, known]);
  const busy = action.busy || Boolean(opening), form = !made || !made.problem;
  return <Modal title={starter.label} description={starter.description ?? undefined} persistent={busy} onClose={() => { if (!busy) onClose(); }} footer={form
    ? <><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" form="starter-form" disabled={busy || !allowed}>{busy ? 'Creating…' : 'Create'}</Button></>
    : <Button disabled={busy} onClick={() => ask(true)}>Open its chat</Button>}>
    {form ? <StarterForm starter={starter} action={{ ...action, busy }} values={values} setValues={setValues} onMade={setMade}/> : <Made made={made}/>}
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
  const { state } = useWorkspace(), [asked, open] = useState(null), starters = state.starters ?? [];
  useEffect(() => onOpenStarter(open), []);
  useAsked(open);
  const starter = asked && (starters.find(item => item.id === asked) ?? (asked === '1' ? starters[0] : null));
  return starter ? <StarterModal key={asked} starter={starter} onClose={() => open(null)}/> : null;
}
