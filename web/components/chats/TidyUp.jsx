import { useState } from 'react';
import { Archive, Check, Folder, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { preference, savePreference } from '@/lib/workspace';

const later = 'desk.tidy.until', restDays = 30;

const words = {
  archive: ({ chats }) => ({ Icon: Check, title: `${chats.length} chats with nothing left to do`, detail: 'Merged or answered, and quiet for three months', action: `Archive ${chats.length}` }),
  join: ({ into, from, chats }) => ({ Icon: Folder, title: `“${from.name}” and “${into.name}” look like one project`, detail: chats.length ? `Same repositories. ${chats.length} ${chats.length === 1 ? 'chat moves' : 'chats move'} to “${into.name}”` : `Same repositories, and “${from.name}” has no chats`, action: 'Join them' }),
};

// It only suggests. Nothing happens without a click, and "Not now" gives a month of rest.
export function TidyUp({ tips, busy, onLook, onDo }) {
  const [resting, rest] = useState(() => Number(preference(later, '0')) > Date.now());
  if (resting || !tips.length) return null;
  const notNow = () => { savePreference(later, String(Date.now() + restDays * 86_400_000)); rest(true); };
  return <section className="tidy-up" aria-label="Tidy up"><header><Archive aria-hidden="true"/><strong>Tidy up</strong><small>Nothing is deleted, and you can undo it</small><IconButton size="icon-sm" label="Not now" icon={X} onClick={notNow}/></header>
    <ul>{tips.map(tip => { const { Icon, title, detail, action } = words[tip.kind](tip); return <li key={tip.kind}><Icon aria-hidden="true"/><span><strong>{title}</strong><small>{detail}</small></span>
      {tip.chats.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => onLook(tip, title)}>Look</Button>}<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onDo(tip)}>{action}</Button></li>; })}</ul>
  </section>;
}
