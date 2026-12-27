import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Clock3, Ellipsis, Folder, FolderOpen, FolderPlus, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import { ChatAge, ChatRow, Marker, NameField } from './ChatRow';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useDevices } from '@/lib/devices';
import { allChatsPath, deleteProject, moveSection, newChat, openProject, sortByUse, updateProject } from '@/lib/chat-list';
import { markOf } from '@/lib/chat-shelf.mjs';
import { usePreference } from '@/lib/server-preferences';
import { useSectionDrag } from '@/lib/use-section-drag';
import { Link, preference, savePreference } from '@/lib/workspace';

const firstRows = 3;

function ProjectMenu({ project, projects, onRename }) {
  const index = projects.findIndex(item => item.id === project.id), ordered = usePreference('desktop.projectOrder').length > 0;
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label={`Options for ${project.name}`} title="Project options"><Ellipsis aria-hidden="true"/></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="chat-menu" onCloseAutoFocus={event => { if (document.querySelector('.chat-name')) event.preventDefault(); }}>
      {project.automatic ? <DropdownMenuItem onSelect={() => openProject({ name: project.name, projectIds: project.projectIds })}><FolderPlus aria-hidden="true"/>Make a project</DropdownMenuItem> : <>
        <DropdownMenuItem onSelect={onRename}><Pencil aria-hidden="true"/>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openProject({ id: project.id })}><Settings2 aria-hidden="true"/>Edit project</DropdownMenuItem>
      </>}
      {index > 0 && <DropdownMenuItem onSelect={() => moveSection(projects, project.id, projects[index - 1].id)}><ArrowUp aria-hidden="true"/>Move up</DropdownMenuItem>}
      {index >= 0 && index < projects.length - 1 && <DropdownMenuItem onSelect={() => moveSection(projects, project.id, projects[index + 1].id)}><ArrowDown aria-hidden="true"/>Move down</DropdownMenuItem>}
      {ordered && <DropdownMenuItem onSelect={sortByUse}><Clock3 aria-hidden="true"/>Sort all by last use</DropdownMenuItem>}
      {!project.automatic && <><DropdownMenuSeparator/><DropdownMenuItem onSelect={() => deleteProject(project.id)}><Trash2 aria-hidden="true"/>Ungroup</DropdownMenuItem></>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function useOpen(id, first) {
  const key = `desk.chats.closed.${id}`, [open, set] = useState(() => { const saved = preference(key); return saved ? saved !== 'yes' : first; });
  return [open, () => { savePreference(key, open ? 'yes' : 'no'); set(!open); }];
}

// A closed folder still says when something in it waits.
function Heading({ project, open, onToggle }) {
  const Icon = open ? FolderOpen : Folder, mark = !open && markOf(project.chats);
  return <Button type="button" variant="ghost" className="chat-heading" aria-expanded={open} title={project.repositories.length > 1 ? `${project.name}: ${project.repositories.join(', ')}` : project.name} onClick={onToggle}>
    <Icon aria-hidden="true"/><strong>{project.name}</strong>{project.title && <small>{project.title}</small>}{mark && <Marker kind={mark}/>}{project.lastAt && <ChatAge at={project.lastAt}/>}</Button>;
}

export function ProjectFolder({ project, projects, first, currentKey, filtering, update }) {
  const [kept, toggle] = useOpen(project.id, first), [renaming, rename] = useState(false), open = kept || filtering, { away } = useDevices(), placed = project.elsewhere && away.find(item => item.name === project.name);
  const drag = useSectionDrag(target => moveSection(projects, project.id, target)), movable = !project.elsewhere, all = project.chats.length + project.done.length;
  const shown = project.chats.filter((chat, index) => filtering || index < firstRows || chat.needs || chat.working || chat.key === currentKey), chips = movable && (project.ticket || project.repositories.length > 1 || !project.projectIds.length);
  return <section className="chat-section chat-folder" aria-label={project.name} data-section={movable ? project.id : undefined}>
    <header {...(movable && !renaming ? drag : {})}>
      {renaming ? <NameField initial={project.name} label="Project name" onSave={name => updateProject(project.id, { name })} onClose={() => rename(false)}/> : <><Heading project={project} open={open} onToggle={toggle}/>
        {(movable || placed) && <span className="chat-actions">
          <IconButton size="icon-xs" label={`New chat in ${project.name}`} icon={Plus} onClick={() => newChat(project, placed?.id)}/>
          {movable && <ProjectMenu project={project} projects={projects} onRename={() => rename(true)}/>}
        </span>}</>}
    </header>
    {open && <><ul>{shown.map(chat => <ChatRow key={chat.key} chat={chat} projects={projects} current={chat.key === currentKey} chips={chips} update={update}/>)}</ul>
      {!filtering && all > shown.length && <Button asChild variant="ghost" className="chat-more"><Link href={allChatsPath(project.id)}>{all === 1 ? '1 archived chat' : `All ${all.toLocaleString('en-US')} chats`}<ChevronRight aria-hidden="true"/></Link></Button>}</>}
  </section>;
}
