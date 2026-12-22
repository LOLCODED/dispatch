import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { ArrowUpRight, Asterisk, Check, ChevronDown, CodeXml, CornerDownLeft, Folder, History, LockKeyhole, RefreshCw, MousePointer2, Orbit, Pi, Plus, Shield, SquareTerminal, Terminal, X } from 'lucide-react';
import { SearchSelect } from '@/components/SearchSelect';
import { Select } from '@/components/Select';
import { api, terminal } from '@/lib/workspace';

export const modes = { standard: 'CLI defaults', full: 'Full access', workspace: 'Workspace', 'read-only': 'Read only' };
const profiles = [
  ['codex', 'Codex', Terminal], ['claude', 'Claude Code', Asterisk], ['grok', 'Grok Build', Orbit],
  ['cursor', 'Cursor', MousePointer2], ['opencode', 'OpenCode', CodeXml], ['pi', 'Pi', Pi], ['shell', 'Shell', SquareTerminal],
];

const guides = {
  codex: 'https://developers.openai.com/codex/cli/', claude: 'https://code.claude.com/docs/en/quickstart',
  cursor: 'https://cursor.com/cli', grok: 'https://docs.grok.com/build/overview',
  opencode: 'https://opencode.ai/docs/', pi: 'https://pi.dev/',
};
const canStart = result => ['ready', 'native'].includes(result?.state);
const actions = { login: 'Sign in', connect: 'Connect', error: 'Retry check' };
const displayName = (result, label) => result.unified ? 'Grok Build / Cursor' : label;

export function SessionLauncher({ open, onChange, state, workspaceId, initialFolder, restore, opened, canSplit }) {
  const [busy, starting] = useState(false);
  const launched = useRef(false);
  return <Dialog.Root open={open} onOpenChange={next => { if (!busy) onChange(next); }}>
    <Dialog.Trigger className="new-session" title="New session (⌘T)"><Plus size={18}/>New session</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="jump-overlay"/>
      <Dialog.Content className="session-launcher" aria-describedby={undefined}
        onOpenAutoFocus={event => {
          launched.current = false;
          event.preventDefault();
          event.target.focus();
        }}
        onCloseAutoFocus={event => { if (launched.current) event.preventDefault(); }}>
        <header><Dialog.Title>New session</Dialog.Title>
          <Dialog.Close aria-label="Cancel" disabled={busy}><X size={18}/></Dialog.Close>
        </header>
        <LaunchOptions state={state} workspaceId={workspaceId} initialFolder={initialFolder} restore={restore} canSplit={canSplit}
          busy={busy} starting={starting} opened={(session, beside) => { launched.current = true; opened(session, beside); }}/>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function LaunchOptions({ state, workspaceId, initialFolder, restore, opened, canSplit, busy, starting }) {
  const [selection, pick] = useState(restore?.profile), [access, permit] = useState('standard');
  const [catalog, show] = useState(null), [checking, check] = useState('all');
  const group = useRef(null);
  const available = profiles.filter(([id]) => canStart(catalog?.[id]));
  const locked = profiles.filter(([id]) => actions[catalog?.[id]?.state]);
  const missing = profiles.filter(([id]) => catalog?.[id]?.state === 'missing' && guides[id]);
  const profile = canStart(catalog?.[selection]) ? selection : available[0]?.[0];
  const [beside, split] = useState(false), [error, fail] = useState('');
  const worktrees = state.runs.filter(r => r.worktree && !r.supersededBy && !r.worktreeRemovedAt && terminal.has(r.status));
  const [folder, choose] = useState(() => initialFolder ? 'run:' + initialFolder : restore ? restore.projectId ?? '' : state.projects.length === 1 ? state.projects[0].id : '');
  const worktree = folder.startsWith('run:');
  const unavailable = worktree ? !worktrees.some(r => r.id === folder.slice(4)) : folder && !state.projects.some(p => p.id === folder);
  const history = ['codex', 'claude'].includes(profile);
  function reset() { permit('standard'); fail(''); }
  async function load(data, signal) {
    check(data?.profile || 'all');
    reset();
    try {
      const result = await api('/api/terminals/profiles', data, signal);
      if (signal?.aborted) return;
      show(result);
      const id = data?.profile;
      if (id && canStart(result[id])) pick(id);
      if (id && result[id]?.state === 'error') fail('Could not verify this CLI. Check its installation and try again.');
    } catch {
      if (!signal?.aborted) fail('Could not check local providers. Try refreshing.');
    } finally { if (!signal?.aborted) check(null); }
  }
  useEffect(() => {
    const controller = new AbortController();
    load(undefined, controller.signal);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (catalog && !checking) group.current?.querySelector('input:checked')?.focus();
  }, [catalog, checking]);
  async function launch(resume, login) {
    if (busy || checking || (!login && (!profile || unavailable))) return;
    starting(true);
    fail('');
    try {
      const target = worktree ? { runId: folder.slice(4) } : { projectId: folder };
      const session = await api('/api/terminals', login
        ? { workspaceId, profile: login, access: 'standard', login: true }
        : { ...target, workspaceId, profile, access, history: resume });
      opened(session, canSplit && beside);
      window.dispatchEvent(new Event('dispatch-refresh'));
    } catch (error) { fail(error.message); }
    finally { starting(false); }
  }
  return <>
    <div className="session-provider-heading">
      <span role="status">{checking ? 'Checking providers…' : 'Providers'}</span>
      <button aria-label="Refresh providers" title="Refresh providers" disabled={busy || !!checking}
        onClick={() => load({ refresh: true })}><RefreshCw size={14}/></button>
    </div>
    <div ref={group} className="session-profiles" role="radiogroup" aria-label="Terminal profile">
      {available.map(([value, label, Icon]) => <label key={value}>
        <input type="radio" name="profile" value={value} disabled={busy || !!checking} checked={profile === value}
          onChange={() => { pick(value); reset(); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.repeat) launch(false); }}/>
        <Icon size={18}/>{displayName(catalog[value], label)}
        {catalog[value].state === 'native' && <small>CLI manages sign-in</small>}
        {profile === value && <Check className="chosen" size={16}/>}
      </label>)}
    </div>
    <div className="session-locked">
      {locked.map(([id, label, Icon]) => <button key={id} disabled={busy || !!checking}
        title={catalog[id].state === 'login' ? 'Sign in through the native CLI' : 'Check this CLI for Sessions only'}
        onClick={() => catalog[id].state === 'login' ? launch(false, id) : load({ profile: id })}>
        <Icon size={18}/>{displayName(catalog[id], label)}
        <small><LockKeyhole size={13}/>{checking === id ? 'Checking…' : actions[catalog[id].state]}</small>
      </button>)}
      {missing.length > 0 && <details>
        <summary><ChevronDown size={14}/>More providers</summary>
        {missing.map(([id, label, Icon]) => <a href={guides[id]} key={id} rel="noreferrer">
          <Icon size={18}/>{label}<small>Install CLI <ArrowUpRight size={14}/></small>
        </a>)}
      </details>}
    </div>
    {profile && <>
      <div className="session-settings">
        <div>
          <SearchSelect aria-label="Working folder" searchLabel="Find a folder" icon={Folder} value={folder} limit={20}
            disabled={busy || !!checking} onChange={event => { choose(event.target.value); reset(); }}>
            <option value="">Home folder</option>
            {state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            {worktrees.map(r => <option key={r.id} value={'run:' + r.id}>{'Worktree · ' + r.title}</option>)}
            {unavailable && <option disabled value={folder}>Unavailable</option>}
          </SearchSelect>
        </div>
        {history && <div>
          <Select aria-label="Terminal access" title={modes[access]} data-risk={access === 'full'} icon={Shield} disabled={busy || !!checking} value={access} onChange={event => permit(event.target.value)}>
            {(profile === 'codex' ? Object.keys(modes) : ['standard','full']).map(k => <option key={k} value={k}>{modes[k]}</option>)}
          </Select>
        </div>}
      </div>
      {canSplit && <label className="session-beside"><input type="checkbox" disabled={busy} checked={beside}
        onChange={event => split(event.target.checked)}/>Open beside current session</label>}
      {access === 'full' && <p>This session can run commands without asking for approval.</p>}
      {unavailable && <p role="alert">This folder is unavailable here. Choose its workspace or another folder.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    {profile && <footer>
      {history && access === 'standard' && <button disabled={busy || !!checking || unavailable} onClick={() => launch(true)}><History size={16}/>CLI history</button>}
      <button className="start-session" disabled={busy || !!checking || unavailable} onClick={() => launch(false)}>
        {busy ? 'Opening…' : 'Start session'}<CornerDownLeft size={15}/>
      </button>
    </footer>}
  </>;
}
