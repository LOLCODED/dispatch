import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Laptop, Server } from 'lucide-react';
import { ElsewhereTurns, useSharedChat } from '@/components/chats/ElsewhereTurns';
import { CommandTextarea } from '@/components/CommandTextarea';
import { DeviceNote, DevicePicker } from '@/components/devices/DevicePicker';
import { RemoteTurn } from '@/components/devices/RemoteTurn';
import { IconButton } from '@/components/IconButton';
import { Notice, Problem } from '@/components/ui/notice';
import { refresh, serverOf, useDevices } from '@/lib/devices';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
import { usePreferences } from '@/lib/preferences';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate } from '@/lib/workspace';

function Composer({ id, latest }) {
  const devices = useDevices(), { busy, error, perform } = useAction(), { keybinds } = usePreferences(), [input, setInput] = useState(''), [device, setDevice] = useState(() => serverOf(latest.device, devices));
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
    <CommandTextarea aria-label="Reply" accent={false} placeholder="Reply to dispatch…" maxLength={12000} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => submitOnShortcut(event, keybinds.send)}/>
    <div className="composer-bar"><div className="composer-pickers"><DevicePicker value={device} onChange={setDevice} disabled={busy}/>{!stays && <small className="muted">Starts a new session there from this conversation. The one on {latest.deviceName} stays as it is.</small>}</div>
      <div className="composer-actions"><IconButton type="submit" variant="default" label="Continue" icon={ArrowUpRight} disabled={busy || !input.trim()}/></div></div>
    <DeviceNote value={device}/><Problem>{error}</Problem>
  </form>;
}

const Heading = ({ title, children }) => <header className="run-heading"><Link href="/" className="back-link" aria-label="Back to Home"><ArrowLeft size={15} aria-hidden="true"/></Link><h1>{title}</h1>{children}</header>;

function Conversation({ chat, sent }) {
  const end = useRef(null), missing = (chat?.missing ?? []).map(item => item.name).join(', '), turns = chat?.turns.filter(turn => !sent.some(item => item.id === turn.id)) ?? [];
  useEffect(() => { end.current.scrollTop = end.current.scrollHeight; }, [chat?.latest.id, sent.length, sent.at(-1)?.progress?.phase]);
  return <div className="run-body"><div className="chat-tile" data-direct>
    <section ref={end} tabIndex={0} className="conversation" aria-label="Task conversation">{turns.length > 0 && <ElsewhereTurns turns={turns}/>}{sent.map(item => <RemoteTurn key={item.id} chat={item}/>)}</section>
    {chat && !sent.length && <div className="run-dock">
      {missing && <Notice kind="caution" title={`Not on this computer: ${missing}.`} actions={<Link className="underline underline-offset-2" href="/admin/projects/new">Add a repository</Link>}>You can still talk here.</Notice>}
      <Composer key={chat.id} id={chat.id} latest={chat.latest}/>
    </div>}
  </div></div>;
}

function Place({ device, server }) {
  const Icon = server ? Server : Laptop;
  return <span className="run-state" title={`Ran on ${device}`}><Icon size={13} aria-hidden="true"/>{device}</span>;
}

export function SharedChat({ id }) {
  const { chat, problem } = useSharedChat(id), devices = useDevices(), ids = new Set([id, chat?.id, ...(chat?.turnIds ?? [])]), sent = devices.chats.filter(item => ids.has(item.id) || item.chat && ids.has(item.chat));
  if (!chat && !sent.length) return <main className="run-page"><Heading title={problem ? 'Chat not here yet' : 'Loading chat…'}/><Problem>{problem}</Problem></main>;
  const last = sent.at(-1), device = last?.device ?? chat.latest.deviceName;
  return <main className="run-page">
    <Heading title={chat?.title ?? last.title}><Place device={device} server={Boolean(last) || Boolean(serverOf(chat.latest.device, devices))}/>
      {chat?.forkOf && <Link className="back-link" href={`/shared/${chat.forkOf}`}>Split from another reply</Link>}</Heading>
    <Conversation chat={chat} sent={sent}/>
  </main>;
}
