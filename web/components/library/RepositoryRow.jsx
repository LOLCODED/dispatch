import { useState } from 'react';
import { ArrowDown, ArrowUp, CircleArrowUp, FolderGit2, ListChecks, Puzzle, RotateCw, Server, TriangleAlert } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { isHere, needOf, needText } from '@/lib/library.mjs';
import { PluginCard } from './PluginCard';
import { deviceIcon, RepositoryCard } from './RepositoryCard';

const needIcons = { push: ArrowUp, home: Server, commands: ListChecks, failed: RotateCw, update: CircleArrowUp, broken: TriangleAlert };

function Copying({ item, home }) {
  const { percent, step, to } = item.job, label = `Copying to ${to === home?.id ? home.name : 'this computer'}${step ? `. ${step}` : ''}${percent === null || percent === undefined ? '' : ` ${percent}%`}`;
  return <span className="library-ring" role="img" aria-label={label} style={{ '--done': `${percent ?? 8}%` }}/>;
}

// Being on the server is normal and gets no mark. Only copies on other devices show.
function Marks({ item, data, busy, onOpen, onBring }) {
  const { devices, home } = data, here = devices.find(device => device.here), marked = devices.filter(device => !device.home && item.on[device.id] && home);
  return <span className="library-marks">
    {marked.map(device => <IconButton key={device.id} size="icon-sm" className="library-mark" label={`Also on ${device.here ? 'this computer' : device.name}`} icon={deviceIcon(device)} onClick={onOpen}/>)}
    {(home || item.kind === 'plugin') && !isHere(item) && <IconButton size="icon-sm" className="library-bring" label={`Bring ${item.name} to ${here.home ? here.name : 'this computer'}`} icon={ArrowDown} disabled={busy} onClick={onBring}/>}
  </span>;
}

// A failed copy is tried the way it was asked for the first time.
function again(item, need, { data, act }) {
  if (item.address) return act('add', item.id, { address: item.address, allow: true });
  if (need.to === data.home?.id && !data.home.here) return act('send', item.id);
  return act(item.here ? 'update' : 'bring', item.id, { allow: true });
}

export function RepositoryRow({ item, data, urgent = false, busy, act: perform }) {
  const plugin = item.kind === 'plugin', act = (action, id, more) => perform(action, id, plugin ? { kind: 'plugin', ...more } : more);
  const [open, setOpen] = useState(false), [asking, ask] = useState(null), need = needOf(item), said = need && needText(need, data.home), Icon = connectorIcon(item.icon, plugin ? Puzzle : FolderGit2), Card = plugin ? PluginCard : RepositoryCard, NeedIcon = need && needIcons[need.kind];
  const show = () => setOpen(true), close = value => { setOpen(value); if (!value) ask(null); };
  const askFirst = what => { ask(what); show(); }, publish = () => askFirst('publish');
  const fixes = {
    push: () => act('push', item.id), commands: show, broken: show, update: () => act('update', item.id), home: () => item.remote ? act('send', item.id) : publish(),
    failed: () => again(item, need, { data, act }),
  };
  return <Popover open={open} onOpenChange={close}>
    <PopoverAnchor asChild><li className="library-row" data-open={open || undefined}>
      <Button variant="ghost" className="library-name" aria-haspopup="dialog" aria-expanded={open} onClick={show}><Icon size={17} aria-hidden="true"/><span>{item.name}</span>{urgent && <small>{said.text}</small>}</Button>
      {item.job?.state === 'cloning' ? <Copying item={item} home={data.home}/>
        : urgent ? <Button size="sm" variant="secondary" className="library-fix" disabled={busy} onClick={fixes[need.kind]}><NeedIcon aria-hidden="true"/>{said.action}</Button>
          : <Marks item={item} data={data} busy={busy} onOpen={show} onBring={() => plugin ? askFirst('bring') : act('bring', item.id)}/>}
    </li></PopoverAnchor>
    <PopoverContent className="library-card" aria-label={item.name} onOpenAutoFocus={event => event.preventDefault()}><Card item={item} icon={Icon} data={data} busy={busy} asking={asking} onAsk={ask} act={act}/></PopoverContent>
  </Popover>;
}
