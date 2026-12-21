import { useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Asterisk, Check, CodeXml, CornerDownLeft, Folder, History, MousePointer2, Orbit, Pi, Plus, Shield, SquareTerminal, Terminal, X } from 'lucide-react';
import { SearchSelect } from '@/components/SearchSelect';
import { Select } from '@/components/Select';
import { api, terminal } from '@/lib/workspace';

export const modes = { standard: 'CLI defaults', full: 'Full access', workspace: 'Workspace', 'read-only': 'Read only' };
const profiles = [
  ['codex', 'Codex', Terminal], ['claude', 'Claude Code', Asterisk], ['grok', 'Grok', Orbit],
  ['cursor', 'Cursor', MousePointer2], ['opencode', 'OpenCode', CodeXml], ['pi', 'Pi', Pi], ['shell', 'Shell', SquareTerminal],
];

export function SessionLauncher({ open, onChange, state, workspaceId, initialFolder, opened, canSplit }) {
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
          event.target.querySelector('input:checked')?.focus();
        }}
        onCloseAutoFocus={event => { if (launched.current) event.preventDefault(); }}>
        <header><Dialog.Title>New session</Dialog.Title>
          <Dialog.Close aria-label="Cancel" disabled={busy}><X size={18}/></Dialog.Close>
        </header>
        <LaunchOptions state={state} workspaceId={workspaceId} initialFolder={initialFolder} canSplit={canSplit}
          busy={busy} starting={starting} opened={(id, beside) => { launched.current = true; opened(id, beside); }}/>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function LaunchOptions({ state, workspaceId, initialFolder, opened, canSplit, busy, starting }) {
  const [profile, pick] = useState('codex'), [access, permit] = useState('standard');
  const [beside, split] = useState(false), [error, fail] = useState('');
  const worktrees = state.runs.filter(r => r.worktree && !r.supersededBy && !r.worktreeRemovedAt && terminal.has(r.status));
  const [folder, choose] = useState(() => initialFolder ? 'run:' + initialFolder : state.projects.length === 1 ? state.projects[0].id : '');
  const worktree = folder.startsWith('run:');
  const unavailable = worktree ? !worktrees.some(r => r.id === folder.slice(4)) : folder && !state.projects.some(p => p.id === folder);
  const history = ['codex', 'claude'].includes(profile);
  function reset() { permit('standard'); fail(''); }
  async function launch(resume) {
    if (busy || unavailable) return;
    starting(true);
    fail('');
    try {
      const target = worktree ? { runId: folder.slice(4) } : { projectId: folder };
      const session = await api('/api/terminals', { ...target, workspaceId, profile, access, history: resume });
      opened(session.id, canSplit && beside);
      window.dispatchEvent(new Event('dispatch-refresh'));
    } catch (error) { fail(error.message); }
    finally { starting(false); }
  }
  return <>
    <div className="session-profiles" role="radiogroup" aria-label="Terminal profile">
      {profiles.map(([value, label, Icon]) => <label key={value}>
        <input type="radio" name="profile" value={value} disabled={busy} checked={profile === value}
          onChange={() => { pick(value); reset(); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.repeat) launch(false); }}/>
        <Icon size={18}/>{label}{profile === value && <Check size={16}/>}
      </label>)}
    </div>
    <div className="session-settings">
      <div><span>Folder</span>
        <SearchSelect aria-label="Working folder" searchLabel="Find a folder" icon={Folder} value={folder} limit={20}
          disabled={busy} onChange={event => { choose(event.target.value); reset(); }}>
          <option value="">Home folder</option>
          {state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          {worktrees.map(r => <option key={r.id} value={'run:' + r.id}>{'Worktree · ' + r.title}</option>)}
          {unavailable && <option disabled value={folder}>Unavailable</option>}
        </SearchSelect>
      </div>
      {history && <div><span>Access</span>
        <Select aria-label="Terminal access" icon={Shield} disabled={busy} value={access} onChange={event => permit(event.target.value)}>
          {(profile === 'codex' ? Object.keys(modes) : ['standard','full']).map(k => <option key={k} value={k}>{modes[k]}</option>)}
        </Select>
      </div>}
    </div>
    {canSplit && <label className="session-beside"><input type="checkbox" disabled={busy} checked={beside}
      onChange={event => split(event.target.checked)}/>Open beside current session</label>}
    {access === 'full' && <p>This session can run commands without asking for approval.</p>}
    {unavailable && <p role="alert">This folder is unavailable here. Choose its workspace or another folder.</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {history && access === 'standard' && <button disabled={busy || unavailable} onClick={() => launch(true)}><History size={16}/>CLI history</button>}
      <button className="start-session" disabled={busy || unavailable} onClick={() => launch(false)}>
        {busy ? 'Opening…' : 'Start session'}<CornerDownLeft size={15}/>
      </button>
    </footer>
  </>;
}
