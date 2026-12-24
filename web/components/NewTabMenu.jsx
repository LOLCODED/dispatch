import { useState } from 'react';
import { Folder, Plus, Settings2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { SearchSelect } from '@/components/SearchSelect';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Problem } from '@/components/ui/notice';
import { appShortcutLabel } from '@/lib/shell.mjs';
import { canStart, displayName, profileIcon, startTerminal, terminalProfiles, useTerminalProfiles } from '@/lib/terminal-profiles';
import './new-tab-menu.css';

// What to open and where. Signing in, access and earlier CLI sessions are behind "More options".
export function TerminalChoices({ state, workspaceId, projectId, onOpened, onMore }) {
  const { catalog, error } = useTerminalProfiles(), [folder, setFolder] = useState(projectId ?? (state.projects.length === 1 ? state.projects[0].id : '')), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const known = !folder || state.projects.some(project => project.id === folder), choices = terminalProfiles.filter(([id]) => canStart(catalog?.[id]));
  const start = async profile => {
    setBusy(true); setProblem('');
    try { onOpened(await startTerminal({ projectId: known ? folder : '', workspaceId, profile, history: false })); } catch (failure) { setProblem(failure.message); }
    setBusy(false);
  };
  return <div className="terminal-choices">
    {!catalog && !error && <p role="status">Looking for CLIs…</p>}
    {choices.map(([id, label]) => { const Icon = profileIcon(id); return <Button key={id} type="button" variant="ghost" disabled={busy} onClick={() => start(id)}><Icon size={17} aria-hidden="true"/>{displayName(catalog[id], label)}</Button>; })}
    <Problem>{problem || error}</Problem>
    <footer>
      <SearchSelect aria-label="Folder" title="Folder it opens in" searchLabel="Find a folder" icon={Folder} value={known ? folder : ''} limit={20} disabled={busy} onChange={event => setFolder(event.target.value)}>
        <option value="">Home folder</option>
        {state.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </SearchSelect>
      <IconButton type="button" label="More options" icon={Settings2} onClick={onMore}/>
    </footer>
  </div>;
}

export function NewTabMenu({ open, onOpenChange, ...choices }) {
  return <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger asChild><IconButton type="button" className="new-session" label="New tab" shortcut={appShortcutLabel('T')} icon={Plus}/></PopoverTrigger>
    <PopoverContent className="new-tab-menu" aria-label="New tab" onCloseAutoFocus={event => event.preventDefault()}><TerminalChoices {...choices}/></PopoverContent>
  </Popover>;
}
