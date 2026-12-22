import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, MonitorSmartphone } from 'lucide-react';
import { ElsewhereTurns, useSharedChat } from '@/components/chats/ElsewhereTurns';
import { CommandTextarea } from '@/components/CommandTextarea';
import { IconButton } from '@/components/IconButton';
import { Notice, Problem } from '@/components/ui/notice';
import { submitOnShortcut } from '@/lib/keybinds.mjs';
import { usePreferences } from '@/lib/preferences';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate } from '@/lib/workspace';

function Composer({ id, device }) {
  const { busy, error, perform } = useAction(), { keybinds } = usePreferences(), [input, setInput] = useState('');
  const send = event => {
    event.preventDefault();
    if (busy || !input.trim()) return;
    perform(async () => {
      const run = await api(`/api/shared/chats/${id}/messages`, { input });
      window.dispatchEvent(new Event('dispatch-refresh'));
      navigate(`/chat/${run.id}`);
    });
  };
  return <form className="composer run-composer" onSubmit={send}>
    <CommandTextarea aria-label="Reply" accent={false} placeholder="Reply to Dispatch…" maxLength={12000} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => submitOnShortcut(event, keybinds.send)}/>
    <div className="composer-bar"><small className="muted">Runs on this device in a new session. The one on {device} stays as it is.</small>
      <div className="composer-actions"><IconButton type="submit" variant="default" label="Continue" icon={ArrowUpRight} disabled={busy || !input.trim()}/></div></div>
    <Problem>{error}</Problem>
  </form>;
}

const Heading = ({ title, children }) => <header className="run-heading"><Link href="/" className="back-link" aria-label="Back to Home"><ArrowLeft size={15} aria-hidden="true"/></Link><h1>{title}</h1>{children}</header>;

function Conversation({ chat }) {
  const end = useRef(null), missing = chat.missing.map(item => item.name).join(', ');
  useEffect(() => { end.current.scrollTop = end.current.scrollHeight; }, [chat.latest.id]);
  return <div className="run-body"><div className="chat-tile" data-direct>
    <section ref={end} tabIndex={0} className="conversation" aria-label="Task conversation"><ElsewhereTurns turns={chat.turns}/></section>
    <div className="run-dock">
      {missing && <Notice kind="caution" title={`Not on this device: ${missing}.`} actions={<Link className="underline underline-offset-2" href="/admin/projects/new">Add a repository</Link>}>You can still talk here.</Notice>}
      <Composer key={chat.id} id={chat.id} device={chat.latest.deviceName}/>
    </div>
  </div></div>;
}

export function SharedChat({ id }) {
  const { chat, problem } = useSharedChat(id);
  if (!chat) return <main className="run-page"><Heading title={problem ? 'Chat not here yet' : 'Loading chat…'}/><Problem>{problem}</Problem></main>;
  return <main className="run-page">
    <Heading title={chat.title}><span className="run-state"><MonitorSmartphone size={13} aria-hidden="true"/>{chat.latest.deviceName}</span>
      {chat.forkOf && <Link className="back-link" href={`/shared/${chat.forkOf}`}>Split from another reply</Link>}</Heading>
    <Conversation chat={chat}/>
  </main>;
}
