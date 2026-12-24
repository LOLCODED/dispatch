import { GitBranch, SlidersHorizontal, WandSparkles } from 'lucide-react';
import { WorkspacePicker } from '@/components/DesktopWorkspace';
import { IconButton } from '@/components/IconButton';
import { SearchSelect } from '@/components/SearchSelect';
import { Select } from '@/components/Select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { openStarter } from '@/lib/starters';

const starterPrefix = 'new:';
const actions = { auto: 'Detect action', answer: 'Ask · read only', change: 'Delegate', search: 'Search history' };

function Repository({ state, value, away, servers, onChange }) {
  const choose = ({ target }) => target.value.startsWith(starterPrefix) ? openStarter(target.value.slice(starterPrefix.length)) : onChange(target.value);
  return <SearchSelect searchLabel="Find repository" icon={GitBranch} title="Repository" aria-label="Repository" value={value} onChange={choose}>
    <option value="auto">No repository required</option>
    {state.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    {away.map(({ id, name, origins }) => <option key={id} value={id}>{name} · {servers.find(server => server.origin === origins[0])?.name}</option>)}
    {(state.starters ?? []).map(({ id, label }) => <option key={id} value={starterPrefix + id}>{label}…</option>)}
  </SearchSelect>;
}

// The rarer choices of a request. What is chosen here stays visible beside the icon.
export function RequestOptions({ workspace, state, mode, projectId, away, servers, onMode, onRepository }) {
  return <>
    <Popover>
      <PopoverTrigger asChild><IconButton type="button" label="Options" icon={SlidersHorizontal}/></PopoverTrigger>
      <PopoverContent className="desk composer-options" aria-label="Request options" collisionPadding={10}>
        {!workspace.scope && state.projects.length > 0 && <WorkspacePicker workspace={workspace}/>}
        <Select icon={WandSparkles} aria-label="Action" title="Action" value={mode} onChange={event => onMode(event.target.value)}>
          {Object.entries(actions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </Select>
        {mode !== 'search' && <Repository state={state} value={projectId} away={away} servers={servers} onChange={onRepository}/>}
      </PopoverContent>
    </Popover>
    {mode !== 'auto' && <span className="choice-note">{actions[mode]}</span>}
  </>;
}
