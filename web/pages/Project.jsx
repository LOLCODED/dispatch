import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { NameField } from '@/components/chats/ChatRow';
import { SearchSelect } from '@/components/SearchSelect';
import { updateProject } from '@/lib/chat-list';
import { usePreference } from '@/lib/server-preferences';
import { Link, useWorkspace } from '@/lib/workspace';

function Repositories({ group, projects }) {
  const chosen = projects.filter(project => group.projectIds.includes(project.id)), others = projects.filter(project => !group.projectIds.includes(project.id));
  const save = projectIds => updateProject(group.id, { projectIds });
  return <section className="project-repositories" aria-label="Repositories">
    <header><span>Repositories</span>
      {others.length > 0 && <SearchSelect searchLabel="Find repository" icon={Plus} title="Add a repository" aria-label="Add a repository" value="" onChange={event => { if (event.target.value) save([...group.projectIds, event.target.value]); }}>
        <option value="">Add</option>{others.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </SearchSelect>}
    </header>
    {chosen.map(project => <div key={project.id}><strong>{project.name}</strong><span>{project.repositoryPath}</span>
      <IconButton label={`Remove ${project.name}`} icon={X} onClick={() => save(group.projectIds.filter(id => id !== project.id))}/></div>)}
    {!chosen.length && <p>{group.ticket ? `Chats that mention ${group.ticket} are filed here, whichever repositories they change.` : 'Chats here can use every repository. Add some to file their chats here automatically.'}</p>}
  </section>;
}

export function Project({ id }) {
  const { state } = useWorkspace(), group = usePreference('desktop.workspaces').find(item => item.id === id);
  const [renaming, rename] = useState(group?.name.startsWith('New project'));
  if (!group) return <main className="page"><h1>Project not found</h1><Link href="/">Start a chat</Link></main>;
  return <main className="project-page"><div>
    <header>{renaming ? <NameField initial={group.name} label="Project name" onSave={name => updateProject(id, { name })} onClose={() => rename(false)}/>
      : <><h1>{group.name}</h1><IconButton label="Rename project" icon={Pencil} onClick={() => rename(true)}/></>}</header>
    {group.title && <p>{group.title}</p>}
    <Repositories group={group} projects={state.projects.filter(project => project.id !== state.homeProjectId)}/>
    <p>A repository can be in several projects. A chat you move yourself stays where you put it.</p>
  </div></main>;
}
