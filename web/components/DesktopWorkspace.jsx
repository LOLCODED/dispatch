import { useState } from 'react';
import { FolderPlus, Layers, Pencil } from 'lucide-react';
import { Select } from '@/components/Select';
import { usePreference, setPreference } from '@/lib/server-preferences';
import { useWorkspace } from '@/lib/workspace';

export function useDesktopWorkspace() {
  const { state } = useWorkspace();
  const groups = usePreference('desktop.workspaces');
  const id = usePreference('desktop.scope');
  const scope = groups.find(group => group.id === id);
  const projects = state.projects.filter(p => p.id !== state.homeProjectId);
  const includes = item => !scope || (item.workspaceId ? item.workspaceId === scope.id : scope.projectIds.includes(item.projectId));
  const runs = state.runs.filter(includes);
  const choose = value => {
    setPreference('desktop.scope', value);
  };
  return { groups, scope, choose, projects, state: { ...state, runs, projects: projects.filter(p => !scope || scope.projectIds.includes(p.id)),
    tasks: (state.tasks ?? []).filter(includes),
    sessions: (state.sessions ?? []).filter(includes) } };
}

export function WorkspacePicker({ workspace }) {
  const { scope, groups, projects, choose } = workspace;
  const [draft, setDraft] = useState(null);
  const [error, fail] = useState('');
  function save() {
    const group = { ...draft, name: draft.name.trim() };
    if (groups.some(g => g.id !== group.id && g.name.toLowerCase() === group.name.toLowerCase())) {
      fail('Choose a unique workspace name.');
      return;
    }
    setPreference('desktop.workspaces', [...groups.filter(g => g.id !== group.id), group]);
    choose(group.id);
    setDraft(null);
  }
  return <>
    <Select icon={Layers} title={scope?.name ?? 'All workspaces'} data-compact={!scope} aria-label="Workspace" value={scope?.id ?? ''} onChange={event => { choose(event.target.value); setDraft(null); }}>
      <option value="">All workspaces</option>
      {groups.map(g => <option key={g.id} value={g.id}>{g.name} · {g.projectIds.length}</option>)}
    </Select>
    <button type="button" aria-label="New workspace" title="New workspace" disabled={!projects.length || groups.length >= 40}
      onClick={() => { fail(''); setDraft({ id: crypto.randomUUID(), name: '', projectIds: projects.map(p => p.id) }); }}>
      <FolderPlus size={15}/>
    </button>
    {scope && <button type="button" aria-label="Edit workspace" title="Edit workspace" onClick={() => { fail(''); setDraft(scope); }}><Pencil size={15}/></button>}
    {draft && <section className="scope-editor" aria-label="Workspace repositories">
      <input aria-label="Workspace name" placeholder="Workspace name" value={draft.name} maxLength={60}
        onChange={event => setDraft({ ...draft, name: event.target.value })}/>
      {projects.map(p => <label key={p.id}>
        <input type="checkbox" checked={draft.projectIds.includes(p.id)} onChange={event =>
          setDraft({ ...draft, projectIds: event.target.checked ? [...draft.projectIds, p.id] : draft.projectIds.filter(id => id !== p.id) })}/>
        {p.name}
      </label>)}
      <button type="button" className="desk-primary" onClick={save} disabled={!draft.name.trim() || !draft.projectIds.length || draft.projectIds.length > 100}>Save workspace</button>
      <button type="button" onClick={() => setDraft(null)}>Cancel</button>
      {error && <p role="alert">{error}</p>}
    </section>}
  </>;
}
