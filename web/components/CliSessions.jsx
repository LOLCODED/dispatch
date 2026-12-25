import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Folder, FolderX, LayoutGrid, SquareTerminal } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { IconButton } from '@/components/IconButton';
import { Pager, SearchInput, usePage } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { Skeleton, SkeletonLines } from '@/components/ui/skeleton';
import { Problem } from '@/components/ui/notice';
import { textMatches } from '@/lib/list-view.mjs';
import { relativeTime } from '@/lib/status.mjs';
import { profileIcon, profileName } from '@/lib/terminal-profiles';
import { api } from '@/lib/workspace';
import './cli-sessions.css';

const recentSize = 8, historySize = 30;
let latest = null;
const gone = 'Its folder is gone, so it cannot continue. You can still read it.';

export function useCliSessions(scope) {
  const [found, setFound] = useState(latest), [problem, setProblem] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api('/api/cli-sessions', undefined, controller.signal).then(sessions => setFound(latest = sessions), () => { if (!controller.signal.aborted) setProblem('Could not read the earlier sessions. Open this again to retry.'); });
    return () => controller.abort();
  }, []);
  const sessions = found?.filter(({ projectId }) => !scope?.projectIds?.length || scope.projectIds.includes(projectId));
  return { sessions, problem, loading: !found && !problem };
}

export function useContinue(workspaceId, onOpened) {
  const [busy, setBusy] = useState(null), [problem, setProblem] = useState('');
  const start = async session => {
    setBusy(session.id); setProblem('');
    try { onOpened(await api(`/api/cli-sessions/${session.id}`, { workspaceId }), session.name); window.dispatchEvent(new Event('dispatch-refresh')); } catch (failure) { setProblem(failure.message); }
    setBusy(null);
  };
  return { busy, problem, start };
}

function useFilter(sessions, size) {
  const [query, setQuery] = useState(''), [cli, pick] = useState('all'), used = [...new Set(sessions?.map(session => session.cli))].sort();
  const matching = (sessions ?? []).filter(session => (cli === 'all' || session.cli === cli) && textMatches([session.name, session.where, session.path], query));
  return { query, setQuery, cli, pick, used, page: usePage(matching, size, query + cli) };
}

function Filters({ filter }) {
  return <div className="cli-filters">
    {filter.used.length > 1 && <div role="group" aria-label="CLI">
      {['all', ...filter.used].map(id => { const Icon = id === 'all' ? LayoutGrid : profileIcon(id); return <Button key={id} type="button" variant="ghost" aria-pressed={filter.cli === id} onClick={() => filter.pick(id)}><Icon size={15} aria-hidden="true"/>{id === 'all' ? 'All' : profileName(id)}</Button>; })}
    </div>}
    <SearchInput value={filter.query} onChange={filter.setQuery} label="Find a session" placeholder="Find a session"/>
  </div>;
}

function SessionRow({ session, ...props }) {
  const Icon = profileIcon(session.cli), Place = session.gone ? FolderX : Folder;
  return <Button type="button" variant="ghost" className="cli-session" title={session.gone ? gone : `${profileName(session.cli)} · ${session.path}`} {...props}>
    <Icon size={18} aria-hidden="true"/><span className="cli-session-name">{session.name}</span>
    <span className="cli-session-place" data-gone={session.gone || undefined}><Place size={14} aria-hidden="true"/><span>{session.where}</span></span>
    <time dateTime={session.at}>{relativeTime(session.at)}</time>
  </Button>;
}

const LoadingRows = ({ rows }) => <><span role="status" className="sr-only">Looking for earlier sessions</span>{Array.from({ length: rows }, (_, index) => <div key={index} className="cli-session" data-loading="" aria-hidden="true">
  <Skeleton className="cli-session-mark"/><Skeleton className="cli-session-name" width={`${70 - index * 17 % 40}%`}/><Skeleton width="90px"/><Skeleton className="cli-session-when" width="48px"/>
</div>)}</>;

const Nothing = ({ filter }) => filter.page.items.length === 0 && <p className="cli-none">No session matches.</p>;

export function RecentSessions({ sessions, loading, workspaceId, onOpened, onRead, narrow }) {
  const filter = useFilter(sessions, recentSize), { busy, problem, start } = useContinue(workspaceId, onOpened);
  if (!sessions?.length && !loading) return null;
  return <section className="cli-recent" data-narrow={narrow ? '' : undefined} aria-label="Earlier sessions">
    <header><h2>Pick up where you left off</h2>{loading ? <Skeleton className="cli-filters-loading" width="390px"/> : <Filters filter={filter}/>}</header>
    <Problem>{problem}</Problem>
    <div className="cli-rows" data-narrow={narrow ? '' : undefined}>{loading && <LoadingRows rows={recentSize}/>}{filter.page.items.map(session => <SessionRow key={session.id} session={session} disabled={busy !== null} onClick={() => session.gone ? onRead(session.id) : start(session)}/>)}</div>
    {!loading && <Nothing filter={filter}/>}<Pager paged={filter.page} label="Session pages"/>
  </section>;
}

function useConversation(id) {
  const [read, setRead] = useState({});
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api(`/api/cli-sessions/${id}`, undefined, controller.signal).then(talk => setRead({ id, talk }), failure => { if (!controller.signal.aborted) setRead({ id, problem: failure.message }); });
    return () => controller.abort();
  }, [id]);
  return read.id === id ? read : {};
}

const count = asked => asked === 1 ? '1 message' : `${asked} messages`;

function Conversation({ session, back, workspaceId, onOpened }) {
  const { talk, problem } = useConversation(session.id), { busy, problem: failed, start } = useContinue(workspaceId, onOpened);
  const end = useRef(null);
  useLayoutEffect(() => { if (talk) end.current.scrollTop = end.current.scrollHeight; }, [talk]);
  return <section className="cli-conversation" aria-label={session.name}>
    <header>
      <IconButton className="cli-back" label="Back to the list" icon={ArrowLeft} onClick={back}/>
      <div><h2>{session.name}</h2><p>{[session.path, talk && count(talk.asked), relativeTime(session.at)].filter(Boolean).join(' · ')}</p></div>
      <Button type="button" className="desk-primary" disabled={session.gone || busy !== null} title={session.gone ? gone : 'Opens it in a new tab, where it left off'} onClick={() => start(session)}><SquareTerminal aria-hidden="true"/>Continue</Button>
    </header>
    <Problem>{problem || failed}</Problem>
    <div ref={end} className="cli-talk" tabIndex={0} aria-label="Conversation" aria-busy={!talk && !problem}>
      {!talk && !problem && <SkeletonLines label="Opening the conversation" lines={6}/>}
      {talk?.hidden > 0 && <p className="cli-none">Showing the latest {talk.messages.length} messages.</p>}
      {talk?.messages.map((message, index) => message.you ? <p key={index} className="cli-you">{message.text}</p> : <div key={index} className="cli-answer"><AgentText results={false}>{message.text}</AgentText></div>)}
      {talk?.messages.length === 0 && <p className="cli-none">Nothing was said in this session.</p>}
    </div>
  </section>;
}

export function SessionHistory({ sessions, loading, workspaceId, onOpened, chosen, choose }) {
  const filter = useFilter(sessions, historySize), session = sessions?.find(({ id }) => id === chosen), shown = session ?? filter.page.items[0];
  return <div className="cli-history" data-reading={session ? '' : undefined}>
    <nav aria-label="Earlier sessions">
      {loading ? <><Skeleton className="cli-filters-loading"/><Skeleton className="cli-filters-loading"/></> : <Filters filter={filter}/>}
      <div className="cli-rows" data-narrow="">{loading && <LoadingRows rows={12}/>}{filter.page.items.map(item => <SessionRow key={item.id} session={item} aria-pressed={item === shown} onClick={() => choose(item.id)}/>)}</div>
      {sessions && <Nothing filter={filter}/>}<Pager paged={filter.page} label="Session pages"/>
    </nav>
    {loading && <SkeletonLines className="talk-loading" label="Opening the conversation" lines={6}/>}
    {shown && <Conversation key={shown.id} session={shown} back={() => choose(null)} workspaceId={workspaceId} onOpened={onOpened}/>}
  </div>;
}
