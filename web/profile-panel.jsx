import { SkeletonLines } from '@/components/ui/skeleton';
import { Notice, Problem } from '@/components/ui/notice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Check, CircleUserRound, HardDrive, LogOut, Pencil, Plus, Trash2, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { SwitchRow } from '@/components/Switch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { sendToPanelHost as send } from '@/lib/shell.mjs';
import './styles.css';
import './profile-panel.css';

// This entry runs only in the bundled, network-disabled profile panel.
const { profiles, current, screen, dark, problem, target = null, onDevice = null } = window.panelState;
const sorts = [{ value: 'default', label: 'Saved order' }, { value: 'name', label: 'Name', compare: byText(p => p.name) }];
const titles = { list: () => 'Profiles', local: () => 'New profile', rename: () => 'Rename profile', delete: item => `Delete ${item.name}?`, offline: () => 'Device unavailable',
  deleting: item => `Deleting ${item.name}`, deleted: () => 'Profile deleted', 'not-deleted': item => `${item.name} was not deleted` };
const several = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function ProfileRow({ profile, busy, submit, go }) {
  const selected = profile.id === current, closed = profile.device && !profile.device.online && !profile.open, only = profiles.filter(item => !item.device).length < 2;
  return <div className="profile-item" data-current={selected}>
    <Button variant="ghost" disabled={busy || closed} aria-current={selected || undefined} onClick={() => submit({ action: 'select', id: profile.id })}>
      <CircleUserRound size={17}/><span><strong>{profile.name}</strong><small>{closed ? 'Opens when that device is back' : profile.detail}</small></span>{selected && <Check size={15}/>}
    </Button>
    {(!profile.device || profile.manage) && <><IconButton label={`Rename ${profile.name}`} icon={Pencil} size="icon-sm" onClick={() => go('rename', profile)}/>
      <IconButton label={!profile.device && only ? 'Your only profile cannot be deleted' : `Delete ${profile.name}`} icon={Trash2} size="icon-sm" disabled={!profile.device && only} onClick={() => go('delete', profile)}/></>}
  </div>;
}

function groupsOf(items) {
  const groups = new Map();
  for (const item of items) { const key = item.device?.name ?? ''; groups.set(key, [...groups.get(key) ?? [], item]); }
  return [...groups.values()].map(list => ({ device: list[0].device, items: list }));
}

function ProfileList({ go, submit, busy }) {
  const controls = useListControls(sorts);
  const rows = filterSort(profiles, { query: controls.query, compare: controls.compare, matches: (p,q) => textMatches([p.name, p.device?.name], q) });
  const page = usePage(rows, 8, controls.query + controls.sort);
  return <>
    {onDevice ? <Notice kind="note" title={`You are on ${onDevice.name}’s own screen.`}>That is a device, not a profile. Choose a profile to go back.</Notice>
      : <p>What you are working on, and the device that keeps it.</p>}
    {profiles.length > 8 && <ListControls controls={controls} sorts={sorts} searchLabel="Search profiles"/>}
    <div className="profiles-list">
      {groupsOf(page.items).map(({ device, items }) => <section key={device?.name ?? ''} aria-label={device?.name ?? 'This computer'}>
        <h2 className="profile-group"><DeviceIcon device={device}/>{device?.name ?? 'This computer'}{device && !device.online && <small>Offline</small>}</h2>
        {items.map(profile => <ProfileRow key={profile.id} profile={profile} busy={busy} submit={submit} go={go}/>)}</section>)}
      {!rows.length && <p>No matching profiles.</p>}
      <Pager paged={page}/>
    </div>
    <div className="profile-actions">
      <Button variant="ghost" onClick={() => go('local')}><Plus size={17}/>New profile</Button>
      {onDevice ? <Button variant="ghost" onClick={() => submit({ action: 'signout' })}><LogOut size={17}/>Sign out of this device</Button>
        : <Button variant="ghost" onClick={() => submit({ action: 'settings' })}><HardDrive size={17}/>Where this profile is kept</Button>}
    </div>
  </>;
}

const refusal = ({ running, terminals }) => [running.length && `Stop ${running.map(title => `“${title}”`).join(', ')}`, terminals.length && `Close ${terminals.length === 1 ? 'the terminal' : 'the terminals'} ${terminals.join(', ')}`].filter(Boolean).join('. ');

function Unsaved({ items }) {
  const text = ({ files, commits }) => files === null ? 'could not be checked' : [files && several(files, 'uncommitted file'), commits && `${several(commits, 'commit')} not pushed`].filter(Boolean).join(', ');
  return <Notice kind="caution" title="Unfinished work goes with it."><ul className="unsaved-list">{items.map(item => <li key={item.path} title={item.path}><strong>{item.repository ?? 'Folder'}</strong> {item.branch}: {text(item)}</li>)}</ul>Uncommitted files leave with the profile. Commits stay on their branch in your repository.</Notice>;
}

function DeleteProfile({ profile, submit, back, busy, permanent }) {
  const [report, setReport] = useState(null), [error, fail] = useState(''), [erase, setErase] = useState(false);
  useEffect(() => { send({ action: 'report', id: profile.id }).then(setReport, problem => fail(problem.message)); }, []);
  if (error) return <><Problem>{error}</Problem><footer><Button variant="ghost" onClick={back}>Cancel</Button></footer></>;
  if (!report) return <SkeletonLines label="Checking what is in it" lines={3}/>;
  const blocked = refusal(report), contents = [[report.chats, 'chat'], [report.projects, 'project'], [report.widgets, 'widget'], [report.workflows, 'workflow']].filter(([count]) => count).map(item => several(...item)).join(', ');
  return <>
    <p>This {permanent ? 'deletes for good' : 'moves to the trash'}: {contents && `${contents}, `}its Home, settings and saved terminals on this computer. Code in your own repositories is not touched.</p>
    {blocked && <Notice kind="problem" title="It is still working.">{blocked} first.</Notice>}
    {!blocked && report.unsaved.length > 0 && <Unsaved items={report.unsaved}/>}
    {report.stored && <><p>It is also stored on {new URL(report.stored.origin).host}. That copy stays, and your other devices keep it.</p>
      <SwitchRow label={`Also delete what this computer sent to ${new URL(report.stored.origin).host}`} checked={erase} disabled={busy} onChange={setErase}/></>}
    <footer><Button data-default variant="ghost" onClick={back}>Cancel</Button>
      <Button variant="destructive" disabled={busy || Boolean(blocked)} onClick={() => submit({ action: 'delete', id: profile.id, erase, permanent })}>{permanent ? 'Delete for good' : 'Delete profile'}</Button></footer>
  </>;
}

function NameForm({ mode, profile, submit, back, busy }) {
  const save = event => { event.preventDefault(); submit({ action: mode, ...(profile && { id: profile.id }), name: new FormData(event.currentTarget).get('name').trim() }); };
  return <form onSubmit={save}>
    <label>Profile name<Input name="name" defaultValue={profile?.name ?? ''} required maxLength={50} autoComplete="off"/></label>
    {mode === 'local' && <p>Keeps its own chats, projects, widgets, Home and workflows. It uses the same devices and agent sign-ins as your other profiles.</p>}
    <footer><Button type="button" variant="ghost" onClick={back}>Cancel</Button><Button disabled={busy}>{mode === 'rename' ? 'Save' : 'Create'}</Button></footer>
  </form>;
}

const Offline = ({ go, submit }) => <><p>Couldn’t open {onDevice?.name}. {problem}</p>
  <footer><Button variant="ghost" onClick={() => go('list')}>Back to profiles</Button><Button data-default onClick={() => submit({ action: 'retry' })}>Retry</Button></footer></>;
const NotDeleted = ({ go, close }) => <><Problem>{problem}</Problem><p>Everything in it is still here, and you can open it as before.</p>
  <footer><Button variant="ghost" data-default onClick={close}>Close</Button><Button variant="outline" onClick={() => go('delete', { ...target, permanent: problem.includes('trash') })}>{problem.includes('trash') ? 'Delete without the trash' : 'Try again'}</Button></footer></>;

function useKeys(content, back) {
  return event => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); back(); return; }
    const tab = event.key === 'Tab';
    if (!tab && (event.target.tagName !== 'BUTTON' || !['ArrowDown','ArrowUp'].includes(event.key))) return;
    const buttons = [...content.current.querySelectorAll(tab ? 'input, button:not(:disabled)' : '.profile-item > button:first-child, .profile-actions button')];
    if (!buttons.length) return;
    event.preventDefault();
    const direction = event.shiftKey || event.key === 'ArrowUp' ? -1 : 1;
    buttons[(buttons.indexOf(event.target) + direction + buttons.length) % buttons.length].focus();
  };
}

function useFit(content) {
  useLayoutEffect(() => {
    const panel = content.current, resize = () => send({ action: 'resize', height: Math.ceil(panel.getBoundingClientRect().height) });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
}

function Panel() {
  const [{ mode, profile }, setView] = useState({ mode: screen, profile: target }), [error, fail] = useState(''), [busy, wait] = useState(false), content = useRef(null);
  const go = (next, item = null) => { fail(''); setView({ mode: next, profile: item }); }, close = () => send({ action: 'close' });
  const back = () => ['local', 'rename', 'delete'].includes(mode) ? go('list') : close();
  const submit = async data => {
    if (busy) return;
    wait(true);
    try { await send(data); } catch (e) { fail(e.message || 'Unable to update profiles.'); wait(false); }
  };
  useFit(content);
  useEffect(() => {
    const field = content.current.querySelector('input, [aria-current=true], [data-default]') ?? content.current.querySelector('.profile-item>button');
    field?.focus();
    if (mode === 'rename') field?.select();
  }, [mode]);
  return <main className="profile-panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" ref={content} onKeyDown={useKeys(content, back)}>
    <header>
      {['local', 'rename', 'delete'].includes(mode) && <IconButton label="All profiles" icon={ArrowLeft} onClick={() => go('list')} size="icon-sm"/>}
      <h1 id="panel-title">{titles[mode](profile)}</h1><IconButton label="Close" icon={X} onClick={close} size="icon-sm"/>
    </header>
    {mode === 'list' && <ProfileList go={go} busy={busy} submit={submit}/>}
    {mode === 'offline' && <Offline go={go} submit={submit}/>}
    {mode === 'delete' && <DeleteProfile profile={profile} submit={submit} back={back} busy={busy} permanent={profile.permanent === true}/>}
    {mode === 'deleting' && <p role="status">Stopping it and removing its data from this computer…</p>}
    {mode === 'deleted' && <><p role="status">{problem}</p><footer><Button data-default onClick={close}>Done</Button></footer></>}
    {mode === 'not-deleted' && <NotDeleted go={go} close={close}/>}
    {['local', 'rename'].includes(mode) && <NameForm key={mode} mode={mode} profile={profile} submit={submit} back={back} busy={busy}/>}
    <Problem>{error}</Problem>
  </main>;
}

document.documentElement.classList.toggle('dark', dark);
createRoot(document.getElementById('root')).render(<Panel/>);
