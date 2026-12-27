import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { ChatRow } from './ChatRow';
import { ProjectFolder } from './ProjectFolder';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { byPeriod, firstPeriods, withQuiet } from '@/lib/chat-shelf.mjs';
import { useGrowing } from '@/lib/use-growing';

const pinnedRows = 8, openFolders = 4, loadingWidths = ['62%', '48%', '70%'], monthPattern = / \d{4}$/;

export function Pinned({ chats, projects, currentKey, update }) {
  const [all, showAll] = useState(false), shown = all ? chats : chats.slice(0, pinnedRows);
  if (!chats.length) return null;
  return <section className="chat-section" aria-label="Pinned"><h2>Pinned</h2>
    <ul>{shown.map(chat => <ChatRow key={chat.key} chat={chat} projects={projects} current={chat.key === currentKey} chips update={update}/>)}</ul>
    {chats.length > pinnedRows && <Button type="button" variant="ghost" className="chat-more" onClick={() => showAll(!all)}>{all ? 'Show fewer' : `Show ${chats.length - pinnedRows} more`}</Button>}
  </section>;
}

export function Folders({ projects, filtering, ...row }) {
  const [open, setOpen] = useState(false), used = filtering ? projects.filter(project => project.chats.length) : projects, { shown, quiet } = withQuiet(used), latest = shown.find(project => project.chats.length);
  const folder = project => <ProjectFolder key={project.id} project={project} projects={projects} first={project === latest || projects.length <= openFolders} filtering={filtering} {...row}/>;
  if (!used.length) return null;
  return <><h2>Projects</h2>{shown.map(folder)}
    {quiet.length > 0 && <Button type="button" variant="ghost" className="chat-more chat-quiet" aria-expanded={open} title={open ? 'Hide the projects nobody used for a month' : 'Show the projects nobody used for a month'} onClick={() => setOpen(!open)}><ChevronRight aria-hidden="true"/>{quiet.length} quiet {quiet.length === 1 ? 'project' : 'projects'}</Button>}
    {open && quiet.map(folder)}</>;
}

// Every chat without a project. Older ones follow as you scroll.
export function LooseChats({ chats, projects, currentKey, update }) {
  const [limit, end] = useGrowing(chats.length);
  if (!chats.length) return null;
  return <section className="chat-section chat-loose" aria-label="Chats">
    {firstPeriods(byPeriod(chats), limit).map(({ name, chats: shown, count }) => <div key={name}><h2>{name}{monthPattern.test(name) && <small>{count}</small>}</h2>
      <ul>{shown.map(chat => <ChatRow key={chat.key} chat={chat} projects={projects} current={chat.key === currentKey} chips update={update}/>)}</ul></div>)}
    {limit < chats.length && <div ref={end} className="chat-loading" role="status" aria-label="Loading older chats">{loadingWidths.map(width => <Skeleton key={width} width={width}/>)}</div>}
  </section>;
}
