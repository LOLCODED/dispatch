import { useState } from 'react';
import { ChevronRight, ExternalLink, SquareTerminal } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { providerIcon } from '@/components/ProviderIcon';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Fold } from '@/components/run/WorkLog';
import { manages, openScreen, useDevices, useHere } from '@/lib/devices';
import { relativeTime } from '@/lib/status.mjs';
import { useAction } from '@/lib/use-action';
import { api, navigate } from '@/lib/workspace';
import './read-line.css';

const kinds = { cli: 'the CLI session', chat: 'the chat', tab: 'the terminal tab' };
export const talkIcon = ({ kind, cli }) => kind === 'tab' ? SquareTerminal : providerIcon(cli);
const messagesText = count => `${count} ${count === 1 ? 'message' : 'messages'}`;

export const Talk = ({ parts }) => <div className="talk">{parts.map((part, index) => part.you ? <p key={index} className="talk-you">{part.text}</p> : <div key={index} className="talk-answer"><AgentText results={false}>{part.text}</AgentText></div>)}</div>;
export const talkFacts = ({ device, at, total }) => [device, at && relativeTime(at), total && messagesText(total)].filter(Boolean).join(' · ');

// Opens it where it lives: as a page here, as a tab that carries on, or on the screen of the device that has it.
function useOpen({ kind, ref, href, origin }) {
  const { busy, error, perform } = useAction(), here = useHere(), { servers } = useDevices(), server = origin && servers.find(item => item.origin === origin), id = ref.split(':').at(-1);
  const open = async () => {
    if (href) return navigate(href);
    if (kind === 'tab') return navigate(`/sessions?open=${id}`);
    if (kind === 'chat') return openScreen(server, `chat-${id}`);
    const tab = await api(`${server ? `/there/${new URL(origin).host}` : ''}/api/cli-sessions/${id}`, {});
    return server ? openScreen(server, 'cli') : navigate(`/sessions?open=${tab.id}`);
  };
  return { busy, error, open: () => perform(open), off: origin && !server?.online ? 'That device is off' : server && !manages(server) ? `${here.name} may only read the chats of ${server.name}` : null, away: server?.name };
}

export function ReadLine({ item }) {
  const [shown, show] = useState(false), { busy, error, open, off, away } = useOpen(item), Icon = talkIcon(item), noun = item.kind === 'cli' ? 'session' : item.kind === 'tab' ? 'tab' : 'chat';
  return <section className="work-log read-line" aria-label={`Read ${item.title}`}>
    <Button variant="ghost" className="work-line" aria-expanded={shown} title={shown ? 'Hide what was read' : 'Show what was read'} onClick={() => show(!shown)}><Icon aria-hidden="true"/><span>Read {kinds[item.kind]} “{item.title}”</span><small>{item.device}</small><ChevronRight aria-hidden="true"/></Button>
    <Fold open={shown}><div className="read-parts"><Talk parts={item.parts}/>
      <footer><small>{item.parts.length < item.total ? `${item.parts.length} of ${messagesText(item.total)}` : messagesText(item.total)}</small><Button type="button" variant="outline" size="sm" disabled={busy || Boolean(off)} title={off ?? undefined} onClick={open}><ExternalLink aria-hidden="true"/>{away ? `Open on ${away}` : `Open the ${noun}`}</Button></footer><Problem>{error}</Problem></div></Fold>
  </section>;
}
