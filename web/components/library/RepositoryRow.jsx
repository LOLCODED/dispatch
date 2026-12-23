import { useState } from 'react';
import { ArrowDown, ArrowUp, FolderGit2, ListChecks, RotateCw, Server } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { needOf, needText } from '@/lib/library.mjs';
import { deviceIcon, RepositoryCard } from './RepositoryCard';

const needIcons = { push: ArrowUp, home: Server, commands: ListChecks, failed: RotateCw };

function Copying({ item, home }) {
  const { percent, step, to } = item.job, label = `Copying to ${to === home?.id ? home.name : 'this computer'}${step ? `. ${step}` : ''}${percent === null || percent === undefined ? '' : ` ${percent}%`}`;
  return <span className="library-ring" role="img" aria-label={label} style={{ '--done': `${percent ?? 8}%` }}/>;
}

// Being on the server is normal and gets no mark. Only copies on other devices show.
function Marks({ item, data, busy, onOpen, onBring }) {
  const { devices, home } = data, here = devices.find(device => device.here), marked = devices.filter(device => !device.home && item.on[device.id] && home);
  return <span className="library-marks">
    {marked.map(device => <IconButton key={device.id} size="icon-sm" className="library-mark" label={`Also on ${device.here ? 'this computer' : device.name}`} icon={deviceIcon(device)} onClick={onOpen}/>)}
    {home && !item.project && <IconButton size="icon-sm" className="library-bring" label={`Bring ${item.name} to ${here.home ? here.name : 'this computer'}`} icon={ArrowDown} disabled={busy} onClick={onBring}/>}
  </span>;
}

export function RepositoryRow({ item, data, urgent = false, busy, act }) {
  const [open, setOpen] = useState(false), [asking, ask] = useState(null), need = needOf(item), said = need && needText(need, data.home), Icon = connectorIcon(item.icon, FolderGit2), NeedIcon = need && needIcons[need.kind];
  const show = () => setOpen(true), close = value => { setOpen(value); if (!value) ask(null); };
  const publish = () => { ask('publish'); show(); };
  const fixes = {
    push: () => act('push', item.id), commands: show, home: () => item.remote ? act('send', item.id) : publish(),
    failed: () => item.address ? act('add', item.id, { address: item.address }) : act(need.to === data.home?.id && !data.home.here ? 'send' : 'bring', item.id),
  };
  return <Popover open={open} onOpenChange={close}>
    <PopoverAnchor asChild><li className="library-row" data-open={open || undefined}>
      <Button variant="ghost" className="library-name" aria-haspopup="dialog" aria-expanded={open} onClick={show}><Icon size={17} aria-hidden="true"/><span>{item.name}</span>{urgent && <small>{said.text}</small>}</Button>
      {item.job?.state === 'cloning' ? <Copying item={item} home={data.home}/>
        : urgent ? <Button size="sm" variant="secondary" className="library-fix" disabled={busy} onClick={fixes[need.kind]}><NeedIcon aria-hidden="true"/>{said.action}</Button>
          : <Marks item={item} data={data} busy={busy} onOpen={show} onBring={() => act('bring', item.id)}/>}
    </li></PopoverAnchor>
    <PopoverContent className="library-card" aria-label={item.name} onOpenAutoFocus={event => event.preventDefault()}><RepositoryCard item={item} icon={Icon} data={data} busy={busy} asking={asking} onAsk={ask} act={act}/></PopoverContent>
  </Popover>;
}
