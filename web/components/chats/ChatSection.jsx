import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Ellipsis, FolderPlus, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import { ChatRow, NameField } from './ChatRow';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useDevices } from '@/lib/devices';
import { deleteProject, moveSection, newChat, openProject, updateProject } from '@/lib/chat-list';
import { preference, savePreference } from '@/lib/workspace';

const firstRows = 3, moreRows = 20;

function ProjectMenu({ section, projects, onRename }) {
  const index = projects.findIndex(item => item.id === section.id);
  const make = () => openProject({ name: section.name, projectIds: section.projectIds });
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label={`Options for ${section.name}`} title="Project options"><Ellipsis aria-hidden="true"/></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="chat-menu" onCloseAutoFocus={event => { if (document.querySelector('.chat-name')) event.preventDefault(); }}>
      {section.automatic ? <DropdownMenuItem onSelect={make}><FolderPlus aria-hidden="true"/>Make a project</DropdownMenuItem> : <>
        <DropdownMenuItem onSelect={onRename}><Pencil aria-hidden="true"/>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openProject({ id: section.id })}><Settings2 aria-hidden="true"/>Edit project</DropdownMenuItem>
      </>}
      {index > 0 && <DropdownMenuItem onSelect={() => moveSection(projects, section.id, projects[index - 1].id)}><ArrowUp aria-hidden="true"/>Move up</DropdownMenuItem>}
      {index >= 0 && index < projects.length - 1 && <DropdownMenuItem onSelect={() => moveSection(projects, section.id, projects[index + 1].id)}><ArrowDown aria-hidden="true"/>Move down</DropdownMenuItem>}
      {!section.automatic && <><DropdownMenuSeparator/><DropdownMenuItem onSelect={() => deleteProject(section.id)}><Trash2 aria-hidden="true"/>Ungroup</DropdownMenuItem></>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function useCollapsed(id) {
  const key = `desk.chats.closed.${id}`, [closed, set] = useState(() => preference(key) === 'yes');
  return [closed, () => { savePreference(key, closed ? 'no' : 'yes'); set(!closed); }];
}

function dragProps(section, projects) {
  if (!projects.some(item => item.id === section.id) || section.elsewhere) return {};
  const type = 'application/x-dispatch-project';
  return {
    draggable: true,
    onDragStart: event => { event.dataTransfer.setData(type, section.id); event.dataTransfer.effectAllowed = 'move'; },
    onDragOver: event => { if (event.dataTransfer.types.includes(type)) event.preventDefault(); },
    onDrop: event => { event.preventDefault(); moveSection(projects, event.dataTransfer.getData(type), section.id); },
  };
}

const summary = (section, closed) => section.title ?? (section.repositories?.length > 1 ? section.repositories.join('  ') : closed && section.chats.length ? String(section.chats.length) : '');

function SettledChats({ chats, ...row }) {
  const [open, setOpen] = useState(false), [limit, setLimit] = useState(moreRows), shown = open || chats.some(chat => chat.key === row.currentKey), hidden = chats.length - limit;
  return <>
    <Button variant="ghost" className="chat-more" aria-expanded={shown} title={shown ? 'Hide settled chats' : 'Show settled chats'} onClick={() => setOpen(!shown)}><Check aria-hidden="true"/>{chats.length} settled</Button>
    {shown && <ul className="chat-settled">{chats.slice(0, limit).map(chat => <ChatRow key={chat.key} chat={chat} projects={row.projects} current={chat.key === row.currentKey} chips={row.chips} update={row.update}/>)}</ul>}
    {shown && hidden > 0 && <Button variant="ghost" className="chat-more" onClick={() => setLimit(limit + moreRows)}>Show {Math.min(hidden, moreRows)} more</Button>}
  </>;
}

export function ChatSection({ section, projects, currentKey, filtering, update }) {
  const [collapsed, toggle] = useCollapsed(section.id), [limit, setLimit] = useState(firstRows), [renaming, rename] = useState(false);
  const { away } = useDevices(), placed = section.elsewhere && away.find(item => item.name === section.name);
  const closed = collapsed && !filtering, project = Boolean(section.projectIds);
  const kept = section.chats.filter((chat, index) => filtering || index < limit || chat.needs || chat.working || chat.key === currentKey);
  const hidden = section.chats.length - kept.length, chips = !section.elsewhere && (!project || section.ticket || section.repositories.length > 1 || !section.projectIds.length);
  return <section className="chat-section" aria-label={section.name}>
    <header {...(project && !renaming ? dragProps(section, projects) : {})}>
      {renaming ? <NameField initial={section.name} label="Project name" onSave={name => updateProject(section.id, { name })} onClose={() => rename(false)}/> : <>
        <button type="button" className="chat-heading" aria-expanded={!closed} onClick={toggle}><strong>{section.name}</strong><small>{summary(section, closed)}</small></button>
        {(project || placed) && <span className="chat-actions">
          <button type="button" aria-label={`New chat in ${section.name}`} title="New chat in this project" onClick={() => newChat(section, placed?.id)}><Plus aria-hidden="true"/></button>
          {project && <ProjectMenu section={section} projects={projects} onRename={() => rename(true)}/>}
        </span>}
      </>}
    </header>
    {!closed && <ul>{kept.map(chat => <ChatRow key={chat.key} chat={chat} projects={projects} current={chat.key === currentKey} chips={chips} update={update}/>)}</ul>}
    {!closed && hidden > 0 && <button type="button" className="chat-more" onClick={() => setLimit(limit + moreRows)}>Show {Math.min(hidden, moreRows)} more</button>}
    {!closed && !hidden && !filtering && limit > firstRows && section.chats.length > firstRows && <button type="button" className="chat-more" onClick={() => setLimit(firstRows)}>Show less</button>}
    {!closed && section.done?.length > 0 && <SettledChats chats={section.done} projects={projects} currentKey={currentKey} chips={chips} update={update}/>}
  </section>;
}
