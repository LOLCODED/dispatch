import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Check, ChevronDown, FolderInput, Laptop, Server, X } from 'lucide-react';
import { Checkbox } from '@/components/Checkbox';
import { IconButton } from '@/components/IconButton';
import { SearchInput } from '@/components/ListControls';
import { Select } from '@/components/Select';
import { ChatMarker, ChatTime } from '@/components/chats/ChatRow';
import { TidyUp } from '@/components/chats/TidyUp';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Problem } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { useChats } from '@/lib/chat-list';
import { findChats, homeName, tidyUps } from '@/lib/chat-shelf.mjs';
import { useDevices } from '@/lib/devices';
import { loosePlace, useChatBatch } from '@/lib/use-chat-batch';
import { useGrowing } from '@/lib/use-growing';
import { Link } from '@/lib/workspace';
import './all-chats.css';

const number = count => count.toLocaleString('en-US');
const everything = { query: '', project: '', device: '', archived: false };
const asked = () => { const search = new URLSearchParams(location.search); return { ...everything, project: search.get('project') ?? '', archived: search.has('archived') }; };

function Filters({ rows, projects, filter, change }) {
  const devices = [...new Set(rows.map(row => row.device ?? ''))].sort(), archived = rows.filter(row => row.settled).length;
  return <div className="chat-filters"><SearchInput value={filter.query} onChange={query => change({ query })} label="Find a chat" placeholder="Find a chat…"/>
    <Select aria-label="Project" value={filter.project} onChange={event => change({ project: event.target.value })}><option value="">Any project</option><option value={loosePlace.id}>No project</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</Select>
    {devices.length > 1 && <Select aria-label="Device" value={filter.device || 'any'} onChange={event => change({ device: event.target.value === 'any' ? '' : event.target.value })}><option value="any">Any device</option>{devices.filter(Boolean).map(name => <option key={name} value={name}>{name}</option>)}</Select>}
    {archived > 0 && <Button type="button" size="sm" variant={filter.archived ? 'secondary' : 'outline'} aria-pressed={filter.archived} onClick={() => change({ archived: !filter.archived })}>Archived {number(archived)}</Button>}
  </div>;
}

function Row({ chat, project, checked, onCheck }) {
  const { self } = useDevices(), Icon = chat.atHome ? Server : Laptop;
  return <li data-archived={chat.settled || undefined}><Checkbox checked={checked} disabled={chat.sent} onChange={onCheck}><span className="sr-only">Select {chat.title}</span></Checkbox>
    <Link href={chat.href}><ChatMarker chat={chat}/><strong>{chat.title}</strong>{chat.settled && <Archive role="img" aria-label="Archived"/>}</Link>
    <span className="all-project">{project}</span><span className="all-device"><Icon aria-hidden="true"/>{chat.device ?? self.name ?? 'This computer'}</span><ChatTime chat={chat}/></li>;
}

function Rows({ found, projects, picked, pick }) {
  const [limit, end] = useGrowing(found.length);
  return <><ul className="all-list">{found.slice(0, limit).map(chat => <Row key={chat.key} chat={chat} project={homeName(chat, projects)} checked={picked.has(chat.key)} onCheck={on => pick(chat, on)}/>)}</ul>
    {limit < found.length && <div ref={end} className="chat-loading" role="status" aria-label="Loading more chats"><Skeleton width="40%"/><Skeleton width="30%"/></div>}</>;
}

function Selection({ chats, projects, batch, clear }) {
  const idle = chats.filter(chat => !chat.working), back = idle.length > 0 && idle.every(chat => chat.settled), waiting = back ? idle : idle.filter(chat => !chat.settled);
  const places = projects.filter(project => !project.elsewhere && !(project.automatic && chats.some(chat => chat.shared)));
  const run = async work => { if (await work) clear(); };
  if (!chats.length) return null;
  return <div className="chat-selection" role="toolbar" aria-label="Selected chats"><strong>{number(chats.length)} selected</strong>
    <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="outline" disabled={batch.busy}><FolderInput aria-hidden="true"/>Move to<ChevronDown aria-hidden="true"/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="chat-menu">{[...places, loosePlace].map(place => <DropdownMenuItem key={place.id} onSelect={() => run(batch.move(chats, place))}>{place.name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
    <Button type="button" variant="outline" disabled={batch.busy || !waiting.length} onClick={() => run(batch.settle(waiting, !back))}>{back ? <ArchiveRestore aria-hidden="true"/> : <Archive aria-hidden="true"/>}{back ? 'Bring back' : 'Archive'} {number(waiting.length)}</Button>
    <IconButton label="Select none" icon={X} onClick={clear}/></div>;
}

function Done({ batch: { last, busy, forget } }) {
  if (!last?.words) return null;
  return <div className="chat-done" role="status"><Check aria-hidden="true"/><span>{last.words}</span><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={last.undo}>Undo</Button><IconButton size="icon-sm" label="Close" icon={X} onClick={forget}/></div>;
}

export function AllChats() {
  const { rows, projects } = useChats(), [filter, setFilter] = useState(asked), [look, setLook] = useState(null), [picked, setPicked] = useState(() => new Set()), batch = useChatBatch();
  const found = useMemo(() => findChats(rows, { ...filter, only: look?.keys }, row => [homeName(row, projects), row.device]), [rows, projects, filter, look]), tips = useMemo(() => tidyUps({ rows, projects }), [rows, projects]);
  const change = part => { setFilter({ ...filter, ...part }); setPicked(new Set()); }, chosen = found.filter(chat => picked.has(chat.key)), choices = found.filter(chat => !chat.sent), all = chosen.length > 0 && chosen.length === choices.length;
  const pick = (chat, on) => { const next = new Set(picked); if (on) next.add(chat.key); else next.delete(chat.key); setPicked(next); };
  const show = (tip, title) => { const keys = new Set(tip.chats.map(chat => chat.key)); setFilter(everything); setLook({ title, keys }); setPicked(keys); };
  const narrowed = Object.values(filter).some(Boolean), leave = () => { setLook(null); setPicked(new Set()); };
  return <main className="page all-chats"><header><h1>All chats</h1><small>{number(rows.length)}</small></header>
    {look ? <div className="chat-look"><strong>{look.title}</strong><Button type="button" variant="ghost" size="sm" onClick={leave}>Show all chats</Button></div> : <><Filters rows={rows} projects={projects} filter={filter} change={change}/>
      <TidyUp tips={narrowed ? [] : tips} busy={batch.busy} onLook={show} onDo={tip => tip.kind === 'join' ? batch.join(tip) : batch.settle(tip.chats, true)}/></>}
    <Done batch={batch}/><Problem onDismiss={() => batch.setError('')}>{batch.error}</Problem>
    {choices.length > 0 && <Checkbox checked={all} onChange={on => setPicked(new Set(on ? choices.map(chat => chat.key) : []))}>{`Select all ${number(choices.length)}`}</Checkbox>}
    <Rows key={JSON.stringify([filter, look?.title])} found={found} projects={projects} picked={picked} pick={pick}/>
    {!found.length && <p className="muted">{rows.length ? 'No chat matches.' : 'Your chats will be here.'}</p>}
    <Selection chats={chosen} projects={projects} batch={batch} clear={look ? leave : () => setPicked(new Set())}/>
  </main>;
}
