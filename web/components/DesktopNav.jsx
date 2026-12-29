import { useEffect, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { useDevices } from '@/lib/devices';
import { Library, MessageSquare, Plus, SquareTerminal, Workflow, Search, Settings, PanelLeft, PanelLeftOpen, Puzzle, X, CircleUserRound, Server, Undo2, ChevronsUpDown, LogOut } from 'lucide-react';
import { needsAttention, workflowKey } from '../../src/workflow-definition.mjs';
import { Logo } from './Logo';
import { extensionPath } from './ExtensionFrame';
import { ListControls, Pager, useListControls, usePage } from './ListControls';
import { ChatList } from './chats/ChatList';
import { StarterDialog } from './starters/StarterDialog';
import { UpdateNotice } from './updates/UpdateNotice';
import { ProjectDialog } from './chats/ProjectDialog';
import { newChat, useChats } from '@/lib/chat-list';
import { useTerminals } from '@/lib/terminals';
import { useFlowCounts } from '@/lib/use-flows';
import { boardView } from '@/lib/board.mjs';
import { byText, filterSort, textMatches } from '@/lib/list-view.mjs';
import { api, Link, navigate, preference, savePreference, useWorkspace } from '@/lib/workspace';
import { appShortcut, canSwitchProfiles, onProfileName, profileName, searchShortcutLabel, showProfiles } from '@/lib/shell.mjs';

const pages = [['/library', 'Library', Library], ['/sessions', 'CLI', SquareTerminal], ['/workflows', 'Workflows', Workflow]];
const pageWords = { '/chats/all': ['archive', 'tidy', 'clean up'], '/sessions': ['sessions', 'terminals'], '/workflows': ['running', 'jobs', 'tasks', 'background', 'automations'] };
const searchDelayMs = 180;

function useMessageMatches(query) {
  const [matches, setMatches] = useState([]);
  useEffect(() => {
    if (query.trim().length < 3) { setMatches([]); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => api('/api/director/search?q=' + encodeURIComponent(query), undefined, controller.signal).then(setMatches, () => {}), searchDelayMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);
  return matches;
}

const excerptParts = text => text.split(/\x01([^\x02]*)\x02/).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part);

// A match can sit in an earlier turn; its chat opens at the latest one.
function messageRows(matches, rows, listed) {
  const chats = new Map(matches.flatMap(match => {
    const row = rows.find(item => item.entry.chain.some(run => run.id === match.id));
    return row && !listed.has(row.href) ? [[row.key, { row, match }]] : [];
  }).reverse());
  return [...chats.values()].reverse().map(({ row, match }) => ({ href: row.href, label: row.title, kind: row.settled ? 'Archived' : row.repositories.join('  '), excerpt: match.excerpt }));
}
const sorts = [{ value: 'default', label: 'Suggested' }, { value: 'name', label: 'Name', compare: byText(row => row.label) }];

function Palette({ state, terminals, plugins, close }) {
  const controls = useListControls(sorts);
  const [index, select] = useState(0);
  const rows = [
    ...[['/', 'New chat'], ...pages, ['/chats/all', 'All chats'], ['/#tasks', 'Work'], ['/sessions?new=1', 'New CLI tab'], ['/setup', 'Settings'], ['/brain', 'Memory'], ['/admin/projects', 'Repositories'], ['/setup/integrations', 'Integrations']]
      .map(([href, label]) => ({ href, label, kind: 'Go to', keywords: pageWords[href] ?? [] })),
    ...(state.starters ?? []).map(({ id, label, connector }) => ({ href: `/?new=${id}`, label, kind: connector })),
    ...plugins.map(view => ({ href: extensionPath(view), label: view.title, kind: 'Plugin' })),
    ...terminals.map(s => ({ href: '/sessions?open=' + s.id, label: s.name, kind: [s.profile, s.activity, s.device?.name].filter(Boolean).join(' · ') })),
    ...Object.values(boardView(state)).flat().map(({ title, key, latest, request, state }) => ({
      href: latest ? '/chat/' + latest.id : '/?task=' + key + '#tasks', label: title, kind: latest?.project?.name || state,
      keywords: [request, latest?.excerpt, latest?.delivery?.pr?.url, latest?.provider],
    })),
  ];
  const { rows: chats } = useChats(), matches = useMessageMatches(controls.query);
  rows.push(...chats.filter(chat => chat.shared).map(chat => ({ href: chat.href, label: chat.title, kind: `On ${chat.device}` })));
  const found = filterSort(rows, { query: controls.query, compare: controls.compare,
    matches: (row, q) => textMatches([row.label, row.kind, ...(row.keywords ?? [])], q) });
  const results = [...found, ...messageRows(matches, chats, new Set(found.map(row => row.href)))];
  const page = usePage(results, 8, controls.query + controls.sort);
  useEffect(() => select(0), [controls.query, controls.sort, page.page]);
  function key(event) {
    if (event.target.type !== 'search' || !page.items.length) return;
    if (event.key === 'Enter' && page.items[index]) {
      event.preventDefault();
      close();
      navigate(page.items[index].href);
    } else if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      select((index + (event.key === 'ArrowUp' ? -1 : 1) + page.items.length) % page.items.length);
    }
  }
  return <Dialog.Portal>
    <Dialog.Overlay className="jump-overlay"/>
    <Dialog.Content className="jump" onKeyDown={key} aria-describedby={undefined}>
      <Dialog.Title className="sr-only">Search dispatch</Dialog.Title>
      <header><ListControls controls={controls} sorts={sorts} searchLabel="Find work or commands" placeholder="Find a task, session or command…"/>
        <Dialog.Close aria-label="Close search"><X size={17}/></Dialog.Close></header>
      {page.items.map(({ href, label, kind, excerpt }, i) => <Link href={href} key={href} data-selected={index === i} onClick={close}>
        <span>{label}{excerpt && <em>{excerptParts(excerpt)}</em>}</span><small>{kind}</small>
      </Link>)}
      {!results.length && <p>No matching work.</p>}
      <Pager paged={page}/>
    </Dialog.Content>
  </Dialog.Portal>;
}

// What needs someone comes before new results, and those before what simply goes on.
function WorkflowBadge({ needs, now, alerts }) {
  if (needs) return <small data-bad title={`${needs} ${needs === 1 ? 'needs' : 'need'} you`}>{needs}</small>;
  if (alerts) return <small title="New workflow results">{alerts}</small>;
  return now > 0 && <small data-live title={`${now} going`}>{now}</small>;
}

export function DesktopNav({ path }) {
  const { state, connected } = useWorkspace(), terminals = useTerminals();
  const [collapsed, collapse] = useState(() => preference('desk.collapsed') === 'yes');
  const [search, show] = useState(false);
  const plugins = state.extensions?.filter(view => view.kind === 'workspace') ?? [];
  const [seen, mark] = useState(() => Number(preference('desk.workflows.seen', '0')));
  const results = Object.values(state.workflowChecks ?? {});
  const runs = results.length ? new Map(state.runs.map(r => [r.id, r])) : null;
  const updated = r => Math.max(r.at, Date.parse(runs.get(r.run)?.finishedAt) || 0);
  const latest = Math.max(0, ...results.map(updated));
  useEffect(() => {
    if (path === '/workflows' && latest > seen) {
      mark(latest);
      savePreference('desk.workflows.seen', String(latest));
    }
  }, [path, latest, seen]);
  const alerts = (state.workflows ?? []).filter(w => {
    const result = state.workflowChecks?.[workflowKey(w)];
    return result && updated(result) > seen && w.notify !== 'never' &&
      (w.notify === 'always' || result.attention || needsAttention(runs.get(result.run)));
  }).length;
  const sessions = terminals.filter(s => s.status === 'running').length, flows = useFlowCounts();
  useEffect(() => {
    const key = event => {
      if (appShortcut(event, 't') && location.pathname !== '/sessions' &&
          !document.querySelector('[role="dialog"],[role="alertdialog"]')) {
        event.preventDefault();
        navigate('/sessions?new=1');
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        show(true);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const fold = value => { savePreference('desk.collapsed', value ? 'yes' : 'no'); collapse(value); };
  const current = path === '/director' || path.startsWith('/runs/') || path.startsWith('/chat/') ? '/' : ['/activity', '/running'].includes(path) ? '/workflows' : path;
  const item = ([href, label, Icon]) => <Link key={href} href={href} title={label} aria-label={label}
    aria-current={(href === '/setup' ? /^\/(setup|brain|admin)/.test(current) : href === current) ? 'page' : undefined}>
    <Icon size={18}/><span>{label}</span>{href === '/sessions' && sessions > 0 && <small>{sessions}</small>}
    {href === '/workflows' && <WorkflowBadge {...flows} alerts={alerts}/>}
  </Link>;
  return <aside className="rail" data-collapsed={collapsed}>
    <div className="brand">
      <Link href="/" aria-label="dispatch home"><Logo/><span>dispatch<span className="brand-period">.</span></span></Link>
      {!collapsed && <button aria-label="Collapse sidebar" onClick={() => fold(true)}><PanelLeft size={16}/></button>}
    </div>
    <nav aria-label="Workspace">
      <Link href="/" title="New chat" aria-label="New chat" aria-current={current === '/' && !path.startsWith('/chat/') ? 'page' : undefined}
        onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); newChat(); }}><Plus size={18}/><span>New chat</span></Link>
      <Dialog.Root open={search} onOpenChange={show}>
        <Dialog.Trigger aria-label="Search" title={`Search (${searchShortcutLabel()})`}><Search size={18}/><span>Search</span><kbd>{searchShortcutLabel()}</kbd></Dialog.Trigger>
        {search && <Palette state={state} terminals={terminals} plugins={plugins} close={() => show(false)}/>}
      </Dialog.Root>
      {pages.map(item)}
      <Link className="chats-link" href="/chats" title="Chats" aria-label="Chats" aria-current={path === '/chats' ? 'page' : undefined}><MessageSquare size={18}/><span>Chats</span></Link>
    </nav>
    <ChatList path={path}/>
    <ProjectDialog/>
    <StarterDialog/>
    <nav className="rail-foot" aria-label="Settings and plugins">
      {collapsed && <Button variant="ghost" className="rail-expand" aria-label="Expand sidebar" title="Expand sidebar" onClick={() => fold(false)}><PanelLeftOpen size={18}/></Button>}
      <UpdateNotice/>
      {plugins.map(view => item([extensionPath(view), view.title, Puzzle]))}
      {item(['/setup', 'Settings', Settings])}
      <ProfileControl hosted={state.hosted}/>
    </nav>
    {!connected && <span className="connection-lost" role="status">Server disconnected · retrying</span>}
  </aside>;
}

function ProfileControl({ hosted }) {
  const [name, setName] = useState(profileName);
  useEffect(() => onProfileName(() => setName(profileName())), []);
  const { server } = useDevices();
  if (canSwitchProfiles() && hosted) {
    const place = server?.name ?? location.host;
    return <Button variant="ghost" className="profile-switch" aria-haspopup="dialog" title={`This is ${place}’s own screen. Go back to your profiles`} onClick={showProfiles}>
      <Server size={18}/><span>On {place}</span><Undo2 size={14}/></Button>;
  }
  if (canSwitchProfiles() && name) {
    return <button className="profile-switch" aria-haspopup="dialog" aria-label={'Switch profile · ' + name}
      title={`Profile: ${name}. Switch, rename or delete profiles`}
      onClick={showProfiles}>
      <CircleUserRound size={18}/><span>{name}</span><ChevronsUpDown size={14}/>
    </button>;
  }
  if (!hosted) return null;
  return <form className="profile-signout" method="post" action="/disconnect">
    <button type="submit" title={'Sign out of ' + location.host} aria-label="Sign out this device"><LogOut size={18}/><span>Sign out</span></button>
  </form>;
}
