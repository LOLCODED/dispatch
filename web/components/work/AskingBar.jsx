import { useState } from 'react';
import { ArrowUpRight, ChevronDown, X } from 'lucide-react';
import { Decision } from '@/components/Decision';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { AuthorLogo } from '@/components/ProviderIcon';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { refresh } from '@/lib/devices';
import { askingElsewhere, askingTitle } from '@/lib/needs.mjs';
import { providerName } from '@/lib/providers.mjs';
import { framed } from '@/lib/there.mjs';
import { setPreference, usePreference } from '@/lib/server-preferences';
import { api, Link, useWorkspace } from '@/lib/workspace';
import './asking-bar.css';

const laterKept = 500;
async function answer(item, answers) {
  const { results: [{ problem }] } = await api('/api/needs', { id: crypto.randomUUID(), action: 'answer', items: [{ key: item.key, origin: item.origin, profile: item.profile, answers }] });
  if (problem) throw new Error(problem);
}

function Ask({ item, open, onToggle, onAnswered, onLater }) {
  return <li className="ask" data-open={open || undefined}>
    <div className="ask-line">
      <Button type="button" variant="ghost" aria-expanded={open} title={open ? 'Hide the question' : 'Show the question'} onClick={onToggle}><AuthorLogo provider={item.provider}/><strong>{item.title}</strong><small>{item.text}</small><span className="ask-where"><DeviceIcon device={item}/>{item.device}</span><ChevronDown aria-hidden="true"/></Button>
      <IconButton size="icon-sm" label="Later" icon={X} onClick={onLater}/>
    </div>
    {open && <div className="ask-body">{item.questions ? <Decision runId={item.run} request={{ id: item.key, questions: item.questions }} agent={providerName(item.provider)} provider={item.provider} heading={false} files={false} send={({ answers }) => answer(item, answers)} onAnswered={onAnswered}/> : <p>{item.text}</p>}
      <Button asChild size="sm" variant={item.questions ? 'ghost' : 'default'}><Link href={item.href}>{item.questions ? 'Open the chat' : 'Open the chat to answer'}<ArrowUpRight aria-hidden="true"/></Link></Button></div>}
  </li>;
}

// Other chats that wait for an answer, whichever chat is open. The first click only shows the question.
export function AskingBar({ except = [], away = false }) {
  const { state } = useWorkspace(), later = usePreference('desktop.dismissedOffers'), [open, setOpen] = useState(null), [all, showAll] = useState(false), [answered, setAnswered] = useState([]);
  const items = framed ? [] : askingElsewhere(state, except).filter(({ id, origin }) => !later.includes(id) && !answered.includes(id) && (!away || origin)), shown = all || items.length < 2 ? items : [];
  if (!items.length) return null;
  const putOff = id => setPreference('desktop.dismissedOffers', [...later, id].slice(-laterKept));
  return <section className="asking-bar" aria-label="Other chats that wait for you">
    {items.length > 1 && <Button type="button" variant="ghost" className="asking-all" aria-expanded={all} onClick={() => showAll(!all)}><span className="chat-marker" data-kind="needs" aria-hidden="true"/><strong>{askingTitle(items.length)}</strong><ChevronDown aria-hidden="true"/></Button>}
    {shown.length > 0 && <ul>{shown.map(item => <Ask key={item.id} item={item} open={open === item.id} onToggle={() => setOpen(open === item.id ? null : item.id)} onLater={() => putOff(item.id)} onAnswered={() => { setAnswered(ids => [...ids, item.id]); refresh(); }}/>)}</ul>}
  </section>;
}
