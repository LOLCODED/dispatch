import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Notice, NoticeAction } from '@/components/ui/notice';
import { answerOffer, resumeOffers, undoGroup, useChats } from '@/lib/chat-list';
import { Link } from '@/lib/workspace';
import { groupOffer } from '../../../src/chat-projects.mjs';

const joined = names => names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const kindText = { ticket: 'tickets', repositories: 'repositories' };

function offerText(offer) {
  if (offer.kind === 'ticket') return [`${offer.chats} chats are about ${offer.ticket}.`, 'Group them under the ticket?'];
  const moved = offer.chats === 1 ? ' One other chat moves too.' : offer.chats ? ` ${offer.chats} other chats move too.` : '';
  return [`This chat works in ${joined(offer.repositories)}.`, `Group them as a project?${moved}`];
}

const groupedText = ({ offer }) => offer.kind === 'ticket' ? `New chats that mention ${offer.ticket} go there.` : `New chats about ${joined(offer.repositories)} go there.`;

function OfferForm({ offer, onAnswer }) {
  const [name, setName] = useState(offer.name), [lead, rest] = offerText(offer);
  const submit = event => { event.preventDefault(); if (name.trim()) onAnswer(answerOffer(offer, { name })); };
  return <Notice kind="suggestion" as="form" placement="bar" aria-label="Suggested project" title={lead} onSubmit={submit} dismissLabel="Not now" onDismiss={() => onAnswer(answerOffer(offer))}
    actions={<><Input aria-label="Name" className="h-8 w-40" value={name} maxLength={56} onChange={event => setName(event.target.value)}/><NoticeAction kind="suggestion" type="submit" disabled={!name.trim()}>Group</NoticeAction></>}>{rest}</Notice>;
}

function Grouped({ answer, mode, onAnswer }) {
  const { offer, group } = answer;
  return <Notice kind="note" placement="bar" title={`Grouped as ${group.name}.`} onDismiss={() => onAnswer(null)} actions={<>
    <NoticeAction kind="note" onClick={() => { undoGroup(offer, group); onAnswer(null); }}>Undo</NoticeAction>
    {mode === 'ask' && <NoticeAction kind="note" onClick={() => { resumeOffers(offer.kind, 'always'); onAnswer(null); }}>Always group by {kindText[offer.kind]}</NoticeAction>}
  </>}>{groupedText(answer)}</Notice>;
}

function Stopped({ kind, onAnswer }) {
  return <Notice kind="note" placement="bar" title={`No more suggestions about ${kindText[kind]}.`} onDismiss={() => onAnswer(null)}
    actions={<NoticeAction kind="note" onClick={() => { resumeOffers(kind); onAnswer(null); }}>Keep suggesting</NoticeAction>}>
    You said no twice. Change this in <Link className="underline underline-offset-2" href="/setup#home">Settings</Link>.</Notice>;
}

export function GroupOffer({ runId }) {
  const { rows, context } = useChats(), [answer, setAnswer] = useState(null);
  const offer = groupOffer(rows, runId, context), automatic = offer && context.grouping[offer.kind] === 'always' ? offer : null;
  useEffect(() => { if (automatic) setAnswer(answerOffer(automatic, { name: automatic.name })); }, [automatic?.key]);
  if (answer?.group && context.groups.some(group => group.id === answer.group.id)) return <Grouped answer={answer} mode={context.grouping[answer.offer.kind]} onAnswer={setAnswer}/>;
  if (answer?.stopped) return <Stopped kind={answer.offer.kind} onAnswer={setAnswer}/>;
  return offer && !automatic && <OfferForm key={offer.key} offer={offer} onAnswer={setAnswer}/>;
}
