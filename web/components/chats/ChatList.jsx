import { Problem } from '@/components/ui/notice';
import { useEffect, useState } from 'react';
import { Archive, FolderPlus } from 'lucide-react';
import { StarterEntries } from '@/components/starters/StarterEntries';
import { Folders, LooseChats, Pinned } from './ChatSection';
import { Button } from '@/components/ui/button';
import { useBoardAction } from '@/lib/board-actions';
import { allChatsPath, openProject, sharedChange, useChats } from '@/lib/chat-list';
import { failedTitle, needsOf } from '@/lib/needs.mjs';
import { Link, useWorkspace } from '@/lib/workspace';

const undoMs = 8000;

// Opening a chat marks its reply as read. One on another device is marked there, by the page of that device.
export function useCurrentChat(rows, path, send) {
  const id = path.match(/^\/(?:chat|runs|shared)\/([a-f0-9-]+)$/)?.[1];
  const current = id && rows.find(row => row.entry.chain.some(run => run.id === id));
  const failed = useWorkspace().state.needs?.broken.some(item => item.kind === 'chat' && item.run === current?.runId), unread = (current?.fresh || failed) && !current.shared ? current.runId : null;
  useEffect(() => { if (unread) send(`/api/board/items/${current.key}`, { seen: true }); }, [unread]);
  return current?.key ?? null;
}

function useArchiveUndo() {
  const [archived, set] = useState(null);
  useEffect(() => {
    if (!archived) return;
    const timer = setTimeout(() => set(null), undoMs);
    return () => clearTimeout(timer);
  }, [archived]);
  return [archived, set];
}

export function ChatList({ path, roomy = false }) {
  const { rows, pinned, needs, projects, loose } = useChats(), { error, setError, send } = useBoardAction();
  const [filter, setFilter] = useState(false), [archived, setArchived] = useArchiveUndo(), currentKey = useCurrentChat(rows, path, send);
  const filtering = filter && needs > 0, { state } = useWorkspace(), broken = needsOf('broken', state).length;
  const update = async (chat, change) => {
    const result = await (chat.shared ? send(`/api/shared/chats/${chat.shared}`, sharedChange(change)) : send(`/api/board/items/${chat.key}`, change));
    if (result && change.settled !== undefined) setArchived(change.settled ? chat : null);
    return result;
  };
  const some = chats => filtering ? chats.filter(chat => chat.needs) : chats, row = { projects, currentKey, update }, archivedCount = rows.filter(chat => chat.settled).length;
  return <div className="chat-list" data-roomy={roomy || undefined}>
    <div className="chat-scroll" data-scroller>
      {needs > 0 && <button type="button" className="chat-needs" aria-pressed={filtering} onClick={() => setFilter(!filtering)}>
        <span className="chat-marker" data-kind="needs" aria-hidden="true"/><span>{needs} {needs === 1 ? 'needs' : 'need'} you</span>{filtering && <small>Show all</small>}
      </button>}
      {broken > 0 && path !== '/' && <Link className="chat-needs" href="/"><span className="chat-marker" data-kind="needs" aria-hidden="true"/><span>{failedTitle(broken)}</span></Link>}
      <Pinned chats={some(pinned)} {...row}/>
      <Folders {...row} projects={projects.map(project => ({ ...project, chats: some(project.chats) }))} filtering={filtering}/>
      {!filtering && <button type="button" className="chat-more chat-add" onClick={() => openProject({})}><FolderPlus aria-hidden="true"/>New project</button>}
      {!filtering && <StarterEntries/>}
      <LooseChats chats={some(loose)} {...row}/>
      {!filtering && archivedCount > 0 && <Button asChild variant="ghost" className="chat-more chat-add"><Link href={`${allChatsPath()}?archived=1`}><Archive aria-hidden="true"/>{archivedCount.toLocaleString('en-US')} archived</Link></Button>}
    </div>
    <Problem onDismiss={() => setError('')}>{error}</Problem>
    {archived && <div className="chat-undo" role="status"><span>Archived “{archived.title}”</span><button type="button" onClick={() => update(archived, { settled: false })}>Undo</button></div>}
  </div>;
}
