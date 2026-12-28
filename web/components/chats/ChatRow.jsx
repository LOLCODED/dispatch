import { useState } from 'react';
import { Archive, ArchiveRestore, Check, Clock3, Ellipsis, FolderInput, FolderPlus, Laptop, MonitorSmartphone, Pencil, Pin, PinOff } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useHere } from '@/lib/devices';
import { openProject } from '@/lib/chat-list';
import { Link, navigate } from '@/lib/workspace';
import { ageText, dayText, whenText } from '@/lib/when.mjs';
import { activityAt } from '../../../src/board-state.mjs';
import { looseId } from '../../../src/chat-projects.mjs';

const markers = { needs: 'Needs you', working: 'Working', fresh: 'New reply' };

export function ChatMarker({ chat }) {
  if (chat.parkedUntil && !chat.needs && !chat.working) { const label = `Parked until ${chat.parkedUntil === 'work' ? 'its background work is done' : whenText(new Date(chat.parkedUntil))}`; return <span className="chat-marker chat-parked" role="img" aria-label={label} title={label}><Clock3 aria-hidden="true"/></span>; }
  return <Marker kind={Object.keys(markers).find(key => chat[key])}/>;
}
export function Marker({ kind }) {
  return <span className="chat-marker" data-kind={kind} role={kind && 'img'} aria-label={kind && markers[kind]} title={kind && markers[kind]}/>;
}

export function NameField({ initial, label, onSave, onClose }) {
  const [value, setValue] = useState(initial);
  const save = () => { if (value.trim() && value.trim() !== initial) onSave(value.trim()); onClose(); };
  return <input className="chat-name" autoFocus aria-label={label} value={value} maxLength={label === 'Project name' ? 60 : 160}
    onFocus={event => event.target.select()} onChange={event => setValue(event.target.value)} onBlur={save}
    onKeyDown={event => { if (event.key === 'Enter') save(); else if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}/>;
}

function MoveMenu({ chat, projects, update }) {
  const move = home => update(chat, { home });
  const place = (id, name) => <DropdownMenuItem key={id} onSelect={() => move(id)} aria-current={chat.home === id || undefined}>
    <span className="chat-menu-check">{chat.home === id && <Check aria-hidden="true"/>}</span>{name}
  </DropdownMenuItem>;
  const create = () => openProject({ onCreated: group => update(chat, { home: group.id }) });
  return <DropdownMenuSub>
    <DropdownMenuSubTrigger><FolderInput aria-hidden="true"/>Move to</DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="chat-menu">
      {projects.filter(project => !project.elsewhere && !(chat.shared && project.automatic)).map(({ id, name }) => place(id, name))}{place(looseId, 'Chats')}
      <DropdownMenuSeparator/>
      <DropdownMenuItem onSelect={create}><FolderPlus aria-hidden="true"/>New project</DropdownMenuItem>
    </DropdownMenuSubContent>
  </DropdownMenuSub>;
}

function ChatActions({ chat, projects, update, onRename }) {
  const ArchiveIcon = chat.settled ? ArchiveRestore : Archive, { said } = useHere();
  return <span className="chat-actions">
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`More for ${chat.title}`} title="More"><Ellipsis aria-hidden="true"/></DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="chat-menu" onCloseAutoFocus={event => { if (document.querySelector('.chat-name')) event.preventDefault(); }}>
        <DropdownMenuItem onSelect={() => update(chat, { pinned: !chat.pinned })}>{chat.pinned ? <PinOff aria-hidden="true"/> : <Pin aria-hidden="true"/>}{chat.pinned ? 'Unpin' : 'Pin'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}><Pencil aria-hidden="true"/>Rename</DropdownMenuItem>
        {chat.shared && !chat.working && <DropdownMenuItem onSelect={() => navigate(`/shared/${chat.shared}?reply=here`)}><Laptop aria-hidden="true"/>Continue on {said}</DropdownMenuItem>}
        <MoveMenu chat={chat} projects={projects} update={update}/>
        {!chat.working && <DropdownMenuItem onSelect={() => update(chat, { settled: !chat.settled })}><ArchiveIcon aria-hidden="true"/>{chat.settled ? 'Bring back' : 'Archive'}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  </span>;
}

export function ChatTime({ chat }) {
  const at = activityAt(chat.entry), parked = chat.parkedUntil && chat.parkedUntil !== 'work';
  if (parked) return <small>{dayText(new Date(chat.parkedUntil))}</small>;
  return at && !chat.working ? <ChatAge at={at}/> : null;
}
export const ChatAge = ({ at }) => <time className="chat-time" dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{ageText(at)}</time>;

export function ChatRow({ chat, projects, current, chips, update }) {
  const [renaming, rename] = useState(false);
  if (renaming) return <li className="chat-row"><NameField initial={chat.title} label="Chat name" onSave={title => update(chat, { title })} onClose={() => rename(false)}/></li>;
  return <li className="chat-row">
    <Link href={chat.href} aria-current={current ? 'page' : undefined} title={chat.device && !chat.atHome ? `${chat.title} · ${chat.working ? 'running on' : 'last on'} ${chat.device}` : chat.title}>
      <ChatMarker chat={chat}/><span className="chat-title">{chat.title}</span>
      {chat.device && !chat.atHome && <MonitorSmartphone className="chat-device" role="img" aria-label={`Last on ${chat.device}`}/>}
      {chips && chat.repositories.length > 0 && <small>{chat.repositories.slice(0, 3).join('  ')}{chat.repositories.length > 3 ? ` +${chat.repositories.length - 3}` : ''}</small>}
      <ChatTime chat={chat}/>
    </Link>
    {!chat.sent && <ChatActions chat={chat} projects={projects} update={update} onRename={() => rename(true)}/>}
  </li>;
}
