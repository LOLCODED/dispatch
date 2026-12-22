import { Problem } from '@/components/ui/notice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Check, Laptop, LogOut, MonitorSmartphone, Pencil, Plus, Server, Unlink, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { sendToPanelHost as send } from '@/lib/shell.mjs';
import './styles.css';
import './profile-panel.css';

// This entry runs only in the bundled, network-disabled profile panel.
const { profiles, current, screen, dark, problem, device = 'Mac', canShare = false } = window.panelState;
const active = profiles.find(item => item.id === current);
const sorts = [{ value: 'default', label: 'Saved order' }, { value: 'name', label: 'Name', compare: byText(p => p.name) }];
const titles = { list: 'Profiles', local: 'New local profile', server: 'Connect to server', rename: 'Rename profile',
  forget: 'Forget server?', offline: 'Server unavailable' };

function ProfileList({ go, submit, busy }) {
  const controls = useListControls(sorts);
  const rows = filterSort(profiles, { query: controls.query, compare: controls.compare, matches: (p,q) => textMatches([p.name, p.origin], q) });
  const page = usePage(rows, 6, controls.query + controls.sort);
  return <>
    {profiles.length > 6 && <ListControls controls={controls} sorts={sorts} searchLabel="Search profiles"/>}
    <div className="profiles-list">
      {page.items.map(profile => {
        const Icon = profile.origin ? Server : Laptop;
        const selected = profile.id === current;
        return <div key={profile.id} className="profile-item" data-current={selected}>
          <button disabled={busy} aria-current={selected || undefined} onClick={() => submit({ action: 'select', id: profile.id })}>
            <Icon size={17}/><span><strong>{profile.name}</strong><small>{profile.origin ? new URL(profile.origin).host : 'Local'}</small></span>
            {selected && <Check size={15}/>}
          </button>
          {selected && <IconButton label="Rename profile" icon={Pencil} size="icon-sm" onClick={() => go('rename')}/>}
        </div>;
      })}
      {!rows.length && <p>No matching profiles.</p>}
      <Pager paged={page}/>
    </div>
    <div className="profile-actions">
      <button onClick={() => go('local')}><Plus size={17}/>New local profile</button>
      <button onClick={() => go('server')}><Server size={17}/>Connect to server</button>
    </div>
    {canShare && !active.origin && <div className="profile-actions">
      <button onClick={() => submit({ action: 'sharing' })}><MonitorSmartphone size={17}/>Share with my devices</button>
    </div>}
    {active.origin && <div className="profile-actions">
      <button onClick={() => submit({ action: 'signout' })}><LogOut size={17}/>Sign out this device</button>
      <button onClick={() => go('forget')}><Unlink size={17}/>Forget server</button>
    </div>}
  </>;
}

function Panel() {
  const [mode, setMode] = useState(screen), [error, fail] = useState(''), [busy, wait] = useState(false);
  const content = useRef(null);
  const go = next => { fail(''); setMode(next); };
  const close = () => send({ action: 'close' });
  const back = () => ['list','offline'].includes(mode) ? close() : go('list');
  const submit = async data => {
    if (busy) return;
    wait(true);
    try { await send(data); }
    catch (e) { fail(e.message || 'Unable to update profiles.'); wait(false); }
  };
  useLayoutEffect(() => {
    const panel = content.current;
    const resize = () => send({ action: 'resize', height: Math.ceil(panel.getBoundingClientRect().height) });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const field = content.current.querySelector('input, [aria-current=true], [data-default]');
    field?.focus();
    if (mode === 'rename') field?.select();
  }, [mode]);
  const key = event => {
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
  return <main className="profile-panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" ref={content} onKeyDown={key}>
    <header>
      {mode !== 'list' && <IconButton label="All profiles" icon={ArrowLeft} onClick={() => go('list')} size="icon-sm"/>}
      <h1 id="panel-title">{titles[mode]}</h1>
      <IconButton label="Close" icon={X} onClick={close} size="icon-sm"/>
    </header>
    {mode === 'list' && <ProfileList go={go} busy={busy} submit={submit}/>}
    {mode === 'offline' && <>
      <p>Couldn’t connect to {active.name}. {problem}</p>
      <footer><Button variant="ghost" onClick={() => go('list')}>Switch profile</Button>
        <Button data-default onClick={() => submit({ action: 'retry' })}>Retry</Button></footer>
    </>}
    {mode === 'forget' && <>
      <p>Remove {active.name} from this {device}? Work on the server continues. Sign out or revoke this device on the server to end access.</p>
      <footer><Button data-default variant="ghost" onClick={back}>Cancel</Button>
        <Button variant="destructive" disabled={busy} onClick={() => submit({ action: 'forget' })}>Forget server</Button></footer>
    </>}
    {['local','server','rename'].includes(mode) && <form key={mode} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      submit({ action: mode, name: form.get('name').trim(), address: form.get('address')?.trim() ?? '' });
    }}>
      <label>Profile name<Input name="name" defaultValue={mode === 'rename' ? active.name : ''} required maxLength={50} autoComplete="off"/></label>
      {mode === 'server' && <label>Server URL<Input name="address" placeholder="https://your-private-host" type="url" required autoComplete="off" spellCheck={false}/></label>}
      {mode === 'local' && <p>Separate work, repositories and settings. Local profiles share this {device}’s CLI accounts.</p>}
      {mode === 'server' && <p>Use your private HTTPS address. You’ll pair this {device} with a code from the host.</p>}
      <footer><Button type="button" variant="ghost" onClick={back}>Cancel</Button>
        <Button disabled={busy}>{mode === 'rename' ? 'Save' : mode === 'server' ? 'Connect' : 'Create'}</Button></footer>
    </form>}
    <Problem>{error}</Problem>
  </main>;
}

document.documentElement.classList.toggle('dark', dark);
createRoot(document.getElementById('root')).render(<Panel/>);
