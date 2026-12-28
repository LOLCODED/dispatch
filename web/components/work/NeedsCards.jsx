import { useState } from 'react';
import { ArrowUpRight, Check, TriangleAlert, X } from 'lucide-react';
import { AgentSetupHere } from '@/components/devices/AgentSetupHere';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { SetupIcon } from '@/components/devices/SetupIcon';
import { IconButton } from '@/components/IconButton';
import { AuthorLogo } from '@/components/ProviderIcon';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { openScreen, refresh, useDevices } from '@/lib/devices';
import { atOnce, doneText, failedTitle, fixText, goingTitle, idOf, missingOf, missingTitle, needsOf, placeOf, whyText } from '@/lib/needs.mjs';
import { ageText } from '@/lib/when.mjs';
import { api, Link, useWorkspace } from '@/lib/workspace';
import './needs-cards.css';

const firstRows = 4;

// What was dealt with stays where it was until this page is left, so nothing jumps under the pointer.
function useSettling() {
  const [states, setStates] = useState({}), put = (items, state) => setStates(now => ({ ...now, ...Object.fromEntries(items.map(item => [item.id, { ...now[item.id], ...state, item }])) }));
  const settle = async (action, items) => {
    put(items, { busy: true, problem: null });
    try {
      const { results } = await api('/api/needs', { id: crypto.randomUUID(), action, items: items.map(({ key, origin, profile }) => ({ key, origin, profile })) });
      for (const item of items) { const { problem = null, run } = results.find(result => result.key === item.key && (result.origin ?? null) === (item.origin ?? null)) ?? { problem: 'No answer.' }; put([item], { busy: false, problem, ...(!problem && { done: action, run }) }); }
    } catch (error) { put(items, { busy: false, problem: error.message }); }
    refresh();
  };
  return { states, settle };
}

function Where({ item }) {
  return <span className="need-where">{item.provider && <AuthorLogo provider={item.provider}/>}<DeviceIcon device={item}/>{item.device}{item.profileName && ` · ${item.profileName}`}{item.at && <time dateTime={item.at}>{ageText(Date.parse(item.at))}</time>}</span>;
}

// A chat in another profile of a device has no page here, so that device shows it.
function Title({ item, href }) {
  const { servers } = useDevices(), server = item.origin && servers.find(({ origin }) => origin === item.origin);
  if (server && item.run && !item.near) return <Button type="button" variant="ghost" className="need-title" onClick={() => openScreen(server, `chat-${item.run}`)}>{item.title}</Button>;
  return <Link className="need-title" href={href}>{item.title}</Link>;
}

function Failure({ item, state = {}, onFix, onSetUp }) {
  const { busy, problem, done, run } = state, href = run && !item.origin ? `/chat/${run}` : item.href, label = fixText(item);
  return <li className="need" data-done={Boolean(done) || undefined}>
    <span className="need-text"><Title item={item} href={href}/>{!done && <small>{item.chat && item.chat !== item.title && `${item.chat} · `}{whyText(item)}</small>}<Problem>{problem}</Problem><Where item={item}/></span>
    {done ? <span className="need-done" role="status"><Check aria-hidden="true"/>{doneText[item.fix] ?? 'Trying again'}</span>
      : label ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => atOnce(item) ? onFix(item) : onSetUp(item)}>{(item.use || item.fix === 'signIn') && <AuthorLogo provider={item.use ?? item.provider}/>}{busy ? 'One moment' : label}</Button>
        : <Button asChild size="sm" variant="ghost"><Link href={href}>Open<ArrowUpRight aria-hidden="true"/></Link></Button>}
  </li>;
}

export function FailedCard() {
  const { state } = useWorkspace(), { states, settle } = useSettling(), [all, showAll] = useState(false), [setUp, open] = useState(null);
  const now = needsOf('broken', state), known = new Set(now.map(idOf)), dealt = Object.values(states).filter(({ done, item }) => done === 'fix' && !known.has(item.id)).map(({ item }) => item);
  const going = dealt.length > 0 && now.every(item => states[item.id]?.done), rows = [...now, ...dealt].sort((a, b) => b.at.localeCompare(a.at)), left = now.filter(item => !states[item.id]?.done), ready = left.filter(item => atOnce(item) && !states[item.id]?.busy), shown = all ? rows : rows.slice(0, firstRows);
  if (!rows.length) return null;
  if (going) return <p className="needs-card needs-over" role="status"><Check aria-hidden="true"/>{goingTitle(dealt.length)}</p>;
  return <section className="needs-card" aria-label={failedTitle(left.length)}>
    <header><TriangleAlert aria-hidden="true"/><strong>{failedTitle(left.length)}</strong>
      {ready.length > 1 && <Button type="button" size="sm" onClick={() => settle('fix', ready)}>Try all again</Button>}
      <IconButton size="icon-sm" label={left.length > 1 ? 'I have seen these' : 'I have seen this'} icon={X} onClick={() => settle('seen', left)}/></header>
    <ul>{shown.map(item => <Failure key={item.id} item={item} state={states[item.id]} onFix={one => settle('fix', [one])} onSetUp={open}/>)}</ul>
    {rows.length > firstRows && <Button type="button" variant="ghost" size="sm" className="needs-more" onClick={() => showAll(!all)}>{all ? 'Show fewer' : `Show ${rows.length - firstRows} more`}</Button>}
    {setUp && <AgentSetupHere id={setUp.provider} at={placeOf(setUp.origin)} place={setUp.device} onReady={() => settle('fix', left.filter(item => item.fix === 'signIn' && item.provider === setUp.provider && item.origin === setUp.origin))} onClose={() => open(null)}/>}
  </section>;
}

function Missing({ item, state = {}, onSetUp, onSeen }) {
  return <li className="need">
    <span className="need-text"><span className="need-title need-missing"><SetupIcon kind={item.kind} id={item.what} origin={item.origin}/>{missingTitle(item)}</span><small>{item.kind === 'agent' ? 'Chats there cannot use it until it is signed in again.' : 'Agents there cannot use it until it is set up again.'}</small><Problem>{state.problem}</Problem><Where item={item}/></span>
    <Button type="button" size="sm" variant="outline" onClick={onSetUp}>Set up {item.name}</Button>
    <IconButton size="icon-sm" label={`Hide this about ${item.name}`} icon={X} disabled={state.busy} onClick={onSeen}/>
  </li>;
}

export function MissingCard() {
  const { state } = useWorkspace(), { states, settle } = useSettling(), [all, showAll] = useState(false), [setUp, open] = useState(null);
  const items = missingOf(state).filter(item => !states[item.id]?.done), shown = all ? items : items.slice(0, firstRows);
  if (!items.length && !setUp) return null;
  return <section className="needs-card" aria-label="Needs to be set up again">
    <ul>{shown.map(item => <Missing key={item.id} item={item} state={states[item.id]} onSetUp={() => open(item)} onSeen={() => settle('seen', [item])}/>)}</ul>
    {items.length > firstRows && <Button type="button" variant="ghost" size="sm" className="needs-more" onClick={() => showAll(!all)}>{all ? 'Show fewer' : `Show ${items.length - firstRows} more`}</Button>}
    {setUp && <AgentSetupHere id={setUp.what} kind={setUp.kind} at={placeOf(setUp.origin)} place={setUp.device} onReady={refresh} onClose={() => open(null)}/>}
  </section>;
}
