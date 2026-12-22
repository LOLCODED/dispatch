import { useState } from 'react';
import { Check, FolderPlus, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { createProject, deleteProject, dismissOffer, useChats } from '@/lib/chat-list';
import { groupOffer } from '../../../src/chat-projects.mjs';

const joined = names => names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

function offerText(offer) {
  if (offer.kind === 'ticket') return [`${offer.chats} chats are about ${offer.ticket}.`, 'Group them under the ticket?'];
  const moved = offer.chats === 1 ? ' One other chat moves too.' : offer.chats ? ` ${offer.chats} other chats move too.` : '';
  return [`This chat works in ${joined(offer.repositories)}.`, `Group them as a project?${moved}`];
}

const groupedText = ({ offer, group }) => offer.kind === 'ticket'
  ? `Grouped as ${group.name}. New chats that mention ${offer.ticket} go there.`
  : `Grouped as ${group.name}. New chats about ${joined(offer.repositories)} go there.`;

function OfferForm({ offer, onGroup }) {
  const [name, setName] = useState(offer.name), [lead, rest] = offerText(offer);
  return <form className="group-offer" aria-label="Suggested project" onSubmit={event => { event.preventDefault(); if (name.trim()) onGroup(createProject({ ...offer, name })); }}>
    <FolderPlus size={18} aria-hidden="true"/><p><strong>{lead}</strong> {rest}</p>
    <label><span>Name</span><input value={name} maxLength={56} onChange={event => setName(event.target.value)}/></label>
    <button type="submit" className="group-accept" disabled={!name.trim()}>Group</button>
    <IconButton type="button" label="Not now" icon={X} onClick={() => dismissOffer(offer.key)}/>
  </form>;
}

export function GroupOffer({ runId }) {
  const { rows, context } = useChats(), [accepted, accept] = useState(null);
  if (accepted && context.groups.some(group => group.id === accepted.group.id)) return <div className="group-offer" role="status">
    <Check size={17} aria-hidden="true"/><p>{groupedText(accepted)}</p>
    <button type="button" onClick={() => { deleteProject(accepted.group.id); accept(null); }}>Undo</button>
  </div>;
  const offer = groupOffer(rows, runId, context);
  return offer && <OfferForm key={offer.key} offer={offer} onGroup={group => accept({ offer, group })}/>;
}
