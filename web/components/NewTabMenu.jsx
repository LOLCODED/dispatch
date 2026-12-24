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

function useTerminalStart({ state, workspaceId, projectId, onOpened }) {
  const { catalog, error } = useTerminalProfiles(), [chosen, setFolder] = useState(projectId ?? (state.projects.length === 1 ? state.projects[0].id : '')), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const folder = state.projects.some(project => project.id === chosen) ? chosen : '';
  const choices = terminalProfiles.filter(([id]) => canStart(catalog?.[id])).map(([id, label]) => ({ id, name: displayName(catalog[id], label), Icon: profileIcon(id) }));
  const start = async profile => {
    setBusy(true); setProblem('');
    try { onOpened(await startTerminal({ projectId: folder, workspaceId, profile, history: false })); } catch (failure) { setProblem(failure.message); }
    setBusy(false);
  };
  return { choices, looking: !catalog && !error, problem: problem || error, busy, start, folder, setFolder };
}

function FolderPicker({ projects, folder, disabled, onChange }) {
  return <SearchSelect aria-label="Folder" title="Folder it opens in" searchLabel="Find a folder" icon={Folder} value={folder} limit={20} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">Home folder</option>
    {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
  </SearchSelect>;
}

// Signing in, access and earlier CLI sessions are behind "More options".
function TerminalChoices(props) {
  const { choices, looking, problem, busy, start, folder, setFolder } = useTerminalStart(props);
  return <div className="terminal-choices">
    {looking && <p role="status">Looking for CLIs…</p>}
    {choices.map(({ id, name, Icon }) => <Button key={id} type="button" variant="ghost" disabled={busy} onClick={() => start(id)}><Icon size={17} aria-hidden="true"/>{name}</Button>)}
    <Problem>{problem}</Problem>
    <footer><FolderPicker projects={props.state.projects} folder={folder} disabled={busy} onChange={setFolder}/><IconButton type="button" label="More options" icon={Settings2} onClick={props.onMore}/></footer>
  </div>;
}

// The same choices with room to spare, for when no terminal is open.
export function TerminalTiles(props) {
  const { choices, looking, problem, busy, start, folder, setFolder } = useTerminalStart(props);
  return <div className="terminal-tiles">
    <div className="terminal-where"><span>in</span><FolderPicker projects={props.state.projects} folder={folder} disabled={busy} onChange={setFolder}/></div>
    <div className="terminal-grid" aria-busy={looking || busy}>
      {looking && <p role="status">Looking for CLIs…</p>}
      {choices.map(({ id, name, Icon }) => <Button key={id} type="button" variant="outline" className="terminal-tile" disabled={busy} onClick={() => start(id)}><Icon size={30} aria-hidden="true"/>{name}</Button>)}
      {!looking && <Button type="button" variant="outline" className="terminal-tile" data-more="" title="More options: access, earlier sessions, sign in to a CLI" disabled={busy} onClick={props.onMore}><Settings2 size={30} strokeWidth={1.5} aria-hidden="true"/>More options</Button>}
    </div>
    <Problem>{problem}</Problem>
  </div>;
}

export function NewTabMenu({ open, onOpenChange, ...choices }) {
  return <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger asChild><IconButton type="button" className="new-session" label="New tab" shortcut={appShortcutLabel('T')} icon={Plus}/></PopoverTrigger>
    <PopoverContent className="new-tab-menu" aria-label="New tab" onCloseAutoFocus={event => event.preventDefault()}><TerminalChoices {...choices}/></PopoverContent>
  </Popover>;
}
