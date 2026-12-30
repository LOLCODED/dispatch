import { AskingBar } from '@/components/work/AskingBar';
import { SkeletonPage } from '@/components/ui/skeleton';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ExternalLink, Laptop, MessageSquare, Server } from 'lucide-react';
import { ElsewhereTurns, useSharedChat } from '@/components/chats/ElsewhereTurns';
import { CommandTextarea } from '@/components/CommandTextarea';
import { DeviceNote, DevicePicker } from '@/components/devices/DevicePicker';
import { LocalCopies } from '@/components/devices/LocalCopy';
import { changesOf, RemoteDiff } from '@/components/devices/RemoteDiff';
import { RemoteTurn } from '@/components/devices/RemoteTurn';
import { IconButton } from '@/components/IconButton';
import { panelLooks } from '@/components/run/PanelViews';
import { TileLayout } from '@/components/run/TileLayout';
import { Notice, Problem } from '@/components/ui/notice';
import { manages, openScreen, refresh, serverOf, useDevices } from '@/lib/devices';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
import { shortcutLabel, usePreferences } from '@/lib/preferences';
import { usePreference } from '@/lib/server-preferences';
import { useMediaQuery, useTiles } from '@/lib/tiles';
import { useAction } from '@/lib/use-action';
import { useTerminals } from '@/lib/terminals';
import { frameOf, leaveEvent, terminalIn } from '@/lib/there.mjs';
import { api, Link, navigate } from '@/lib/workspace';

function Composer({ id, latest, remotes }) {
  const devices = useDevices(), { busy, error, perform } = useAction(), { keybinds } = usePreferences(), [input, setInput] = useState(''), [device, setDevice] = useState(() => new URLSearchParams(location.search).get('reply') === 'here' ? '' : serverOf(latest.device, devices));
  const server = devices.usable.find(item => item.origin === device), stays = server?.origin === serverOf(latest.device, devices);
  const send = event => {
    event.preventDefault();
    if (busy || !input.trim()) return;
    perform(async () => {
      if (server) await api('/api/devices/chats', { origin: device, input, chat: id });
      const run = server ? null : await api(`/api/shared/chats/${id}/messages`, { input });
      setInput('');
      refresh();
      if (run) navigate(`/chat/${run.id}`);
    });
  };
  return <form className="composer run-composer" onSubmit={send}>
    <CommandTextarea aria-label="Reply" placeholder="Reply to dispatch…" maxLength={12000} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => submitOnShortcut(event, keybinds.send)}/>
    <div className="composer-bar"><div className="composer-pickers"><DevicePicker value={device} onChange={setDevice} disabled={busy}/>{!stays && <small className="muted">Starts a new session there from this conversation. The one on {latest.deviceName} stays as it is.</small>}</div>
      <div className="composer-actions"><IconButton type="submit" variant="default" label="Continue" icon={ArrowUpRight} disabled={busy || !input.trim()}/></div></div>
    <DeviceNote value={device} remotes={remotes}/><Problem>{error}</Problem>
  </form>;
}

// Words for an agent that is still working there. Sending them ends its turn and carries on from them.
function Redirect({ chat }) {
  const { busy, error, perform } = useAction(), { keybinds } = usePreferences(), [input, setInput] = useState('');
  const send = event => {
    event.preventDefault();
    if (!busy && input.trim()) perform(async () => { await api(`/api/devices/chats/${chat.id}`, { action: 'message', input }); setInput(''); refresh(); });
  };
  return <div className="run-dock"><form className="composer run-composer" onSubmit={send}>
    <CommandTextarea aria-label="Reply" placeholder="Add to what the agent is doing, or change it…" maxLength={12000} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => submitOnShortcut(event, keybinds.send)}/>
    <div className="composer-bar"><div className="composer-actions"><IconButton type="submit" variant="default" label="Interrupt and send" icon={ArrowUpRight} disabled={busy || !input.trim()}/></div></div><Problem>{error}</Problem>
  </form></div>;
}
const steerable = chat => chat?.online && !chat.watch && chat.state === 'sent' && chat.progress?.phase === 'running' && chat.progress.run && !chat.progress.run.question;

const Heading = ({ title, children }) => <header className="run-heading"><Link href="/" className="back-link" aria-label="Back to Home"><ArrowLeft size={15} aria-hidden="true"/></Link><h1>{title}</h1>{children}</header>;

function Conversation({ chat, sent, diffOf, onDiff }) {
  const end = useRef(null), turns = chat?.turns.filter(turn => !sent.some(item => item.id === turn.id)) ?? [], remotes = [...new Set(turns.flatMap(turn => turn.repositories ?? []).map(item => item.remote).filter(Boolean))];
  useEffect(() => { end.current.scrollTop = end.current.scrollHeight; }, [chat?.latest.id, sent.length, sent.at(-1)?.progress?.phase]);
  return <div className="chat-tile" data-direct>
    <AskingBar except={[chat?.id, ...(chat?.turnIds ?? []), ...sent.flatMap(item => [item.id, item.progress?.run?.id])]}/>
    <section ref={end} tabIndex={0} className="conversation" aria-label="Task conversation">{turns.length > 0 && <ElsewhereTurns turns={turns} diffOf={diffOf} onDiff={onDiff}/>}{sent.map(item => <RemoteTurn key={item.id} chat={item}/>)}</section>
    {chat && !sent.length && <div className="run-dock"><LocalCopies chat={chat}/><Composer key={chat.id} id={chat.id} latest={chat.latest} remotes={remotes}/></div>}
    {steerable(sent.at(-1)) && <Redirect chat={sent.at(-1)}/>}
  </div>;
}

function Place({ device, server }) {
  const Icon = server ? Server : Laptop;
  return <span className="run-state" title={`Ran on ${device}`}><Icon size={13} aria-hidden="true"/>{device}</span>;
}

function OpenThere({ server, run }) {
  const { busy, error, perform } = useAction(), label = server.online ? `Open on ${server.name}` : `${server.name} is offline`;
  return <><IconButton label={label} icon={ExternalLink} disabled={busy || !server.online} onClick={() => perform(() => openScreen(server, `chat-${run}`))}/><Problem>{error}</Problem></>;
}

function Panels({ chat, sent, changes, server, layout, compact }) {
  const focusMode = usePreference('runs.tileFocus'), stroke = usePreference('runs.tileStroke') === 'on', { keybinds } = usePreferences();
  const tiles = {
    chat: { title: 'Chat', icon: MessageSquare, render: () => <Conversation chat={chat} sent={sent} diffOf={changes?.run} onDiff={() => compact ? layout.focus('changes') : layout.open('changes')}/> },
    changes: { ...panelLooks.changes, render: () => <RemoteDiff changes={changes} server={server}/> },
  };
  return <div className="run-body"><TileLayout tiles={tiles} layout={layout} compact={compact} focusMode={focusMode} stroke={stroke} fullKey={shortcutLabel(keybinds.fullScreen)}/></div>;
}

function Opened({ chat, sent }) {
  const devices = useDevices(), changes = changesOf({ chat, sent, devices }), last = sent.at(-1), device = last?.device ?? chat.latest.deviceName;
  const origin = last?.origin ?? serverOf(chat.latest.device, devices), server = devices.servers.find(item => item.origin === origin), changed = changes && devices.servers.find(item => item.origin === changes.origin);
  const compact = useMediaQuery('(max-width: 899px)'), layout = useTiles(changed ? ['chat', 'changes'] : ['chat']), showing = compact ? layout.visible[0] === 'changes' : layout.isOpen('changes');
  const toggle = () => !compact ? layout.toggle('changes') : layout.focus(showing ? 'chat' : 'changes');
  useEffect(() => { if (!layout.isOpen('chat')) layout.open('chat'); }, []);
  return <>
    <Heading title={chat?.title ?? last.title}><Place device={device} server={Boolean(server)}/>
      {chat?.forkOf && <Link className="back-link" href={`/shared/${chat.forkOf}`}>Split from another reply</Link>}
      <div className="run-actions">{changed && <IconButton label="Changes" icon={panelLooks.changes.icon} aria-pressed={showing} onClick={toggle}/>}
        {server && manages(server) && <OpenThere server={server} run={last?.progress?.run?.id ?? chat?.latest.id ?? last.id}/>}</div></Heading>
    <Panels chat={chat} sent={sent} changes={changes} server={changed} layout={layout} compact={compact}/>
  </>;
}

// Exactly the page that device shows for this chat, because it is the same one.
function ThereChat({ origin, run, title, server, ids }) {
  const [src] = useState(() => frameOf(origin, `/chat/${run}`)), terminals = useRef([]);
  terminals.current = useTerminals();
  useEffect(() => {
    const leave = event => {
      const terminal = terminalIn(event.detail);
      if (terminal && !terminals.current.some(({ id }) => id === terminal)) return;
      event.preventDefault();
      navigate(event.detail);
    };
    window.addEventListener(leaveEvent, leave);
    return () => window.removeEventListener(leaveEvent, leave);
  }, []);
  return <main className="there-chat"><AskingBar except={[run, ...ids]}/>{!server.online && <Notice kind="note" placement="bar" title={`${server.name} is not answering.`}>This page catches up by itself once it is back.</Notice>}<iframe title={title} src={src} allow="fullscreen; clipboard-write; microphone; gamepad; autoplay"/></main>;
}

// A chat of another profile is not in this one's records, but its background work names it.
const withJob = (servers, id) => servers.find(server => server.jobs?.some(job => job.runId === id)) ?? servers.find(server => new URL(server.origin).host === new URLSearchParams(location.search).get('on'));

// Where the chat has its own page now: the device it runs on, or the one that ran its latest turn. It stays once it is open, also while that device is away.
function useOwnPage({ id, chat, sent, devices }) {
  const open = useRef(null), last = sent.at(-1), known = !last && !chat && withJob(devices.servers, id), run = last ? last.progress?.run?.id : chat?.latest.id ?? id, origin = last ? last.origin : chat ? serverOf(chat.latest.device, devices) : known?.origin;
  const server = devices.servers.find(item => item.origin === origin), ready = run && server?.online && server.pages && manages(server) && !last?.watch;
  if (ready && open.current?.origin !== origin) open.current = { origin, run };
  else if (last && last.origin !== open.current?.origin) open.current = ready ? { origin, run } : null;
  const shown = devices.servers.find(item => item.origin === open.current?.origin);
  return shown ? { ...open.current, server: shown } : null;
}

export function SharedChat({ id }) {
  const devices = useDevices(), { chat, problem } = useSharedChat(id, devices.copies.map(copy => copy.remote + copy.state).join()), ids = new Set([id, chat?.id, ...(chat?.turnIds ?? [])]), sent = devices.chats.filter(item => ids.has(item.id) || item.chat && ids.has(item.chat));
  const own = useOwnPage({ id, chat, sent, devices }), replyHere = new URLSearchParams(location.search).get('reply') === 'here';
  if (own && !chat && !sent.length) return <ThereChat key={own.origin} {...own} ids={[...ids]} title={`Chat on ${own.server.name}`}/>;
  if (!chat && !sent.length && !problem) return <SkeletonPage label="Opening the chat"/>;
  if (!chat && !sent.length) return <main className="run-page"><Heading title="Chat not here yet"/><Problem>{problem}</Problem></main>;
  if (own && !replyHere) return <ThereChat key={own.origin} {...own} ids={[...ids]} title={chat?.title ?? sent.at(-1).title}/>;
  return <main className="run-page"><Opened chat={chat} sent={sent}/></main>;
}
