import { SkeletonRows } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Check, FolderGit2, FolderOpen, Link2, Lock, Plug, Plus, Puzzle } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { SearchInput } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { ChoiceTile, ChoiceTiles } from '@/components/ui/choice-tile';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { addressIn, addressOf, offeredView } from '@/lib/library.mjs';
import { api, Link } from '@/lib/workspace';

function useOffered() {
  const [offered, setOffered] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    let stopped = false;
    api('/api/library/offered').then(value => { if (!stopped) setOffered(value); }, failure => { if (!stopped) setError(failure.message); });
    return () => { stopped = true; };
  }, []);
  return { offered, error };
}

function Offer({ item, host, target, busy, onAdd }) {
  const Icon = connectorIcon(host?.icon, FolderGit2);
  return <li><Button variant="ghost" disabled={busy || item.added} title={item.added ? 'Already in your Library' : `Add ${item.name} to ${target}`} onClick={() => onAdd(addressOf(item))}>
    <Icon size={16} role="img" aria-label={host?.name ?? 'Repository'}/><span>{item.name}</span>
    {item.private && <Lock size={13} role="img" aria-label="Private"/>}{item.added && <Check size={14} role="img" aria-label="Already in your Library"/>}</Button></li>;
}

function Offers({ offered, error, known, query, target, busy, onAdd }) {
  if (error) return <p data-problem="">{error}</p>;
  if (!offered) return <SkeletonRows icons label="Looking at your code hosts" rows={5}/>;
  const { rows, more } = offeredView(offered, known, query), hosts = new Map(offered.hosts.map(host => [host.id, host]));
  return <>
    {rows.length > 0 && <ul aria-label="Repositories to add">{rows.map(item => <Offer key={item.remote} item={item} host={hosts.get(item.host)} target={target} busy={busy} onAdd={onAdd}/>)}</ul>}
    {more > 0 && <p>{more} more, keep typing</p>}
    {offered.hosts.length > 0 && !rows.length && query.trim() && <p>Nothing called “{query.trim()}”.</p>}
    {!offered.hosts.length && <p>Connect a code host to pick from your repositories, or paste an address.</p>}
    {offered.hosts.filter(host => host.problem).map(host => <p key={host.id} data-problem="">{host.name}: {host.problem}</p>)}
  </>;
}

// Asked before anything is fetched, because a plugin's code can do whatever its owner can.
function Trust({ name, target, busy, onAllow, onBack }) {
  return <div className="library-ask"><p><strong>{name}</strong> will run on {target} with your permissions. Add only a plugin you trust.</p>
    <div><Button size="sm" disabled={busy} onClick={onAllow}>Add it</Button><Button size="sm" variant="ghost" onClick={onBack}>Back</Button></div></div>;
}

const shortName = address => address.split(/[/:]/).at(-1).replace(/\.git$/i, '');
function Choices({ items, home, busy, onAdd }) {
  const [plugin, setPlugin] = useState(false), [chosen, choose] = useState(null), takes = plugin ? home?.manages || home?.here : home?.open, target = takes ? home.name : 'this computer';
  if (chosen) return <Trust name={shortName(chosen)} target={target} busy={busy} onAllow={() => onAdd(chosen, { kind: 'plugin', allow: true })} onBack={() => choose(null)}/>;
  return <>
    <ChoiceTiles label="What to add">
      <ChoiceTile icon={FolderGit2} label="Repository" hint="Code that chats work on" on={!plugin} onPress={() => setPlugin(false)}/>
      <ChoiceTile icon={Puzzle} label="Plugin" hint="Something new dispatch can do" on={plugin} onPress={() => setPlugin(true)}/>
    </ChoiceTiles>
    <Find items={items.filter(item => (item.kind === 'plugin') === plugin)} target={target} busy={busy} folders={plugin ? '/setup/integrations#connectors' : '/admin/projects'} onAdd={plugin ? choose : onAdd}/>
  </>;
}

function Find({ items, target, busy, folders, onAdd }) {
  const { offered, error } = useOffered(), [query, setQuery] = useState(''), address = addressIn(query);
  return <>
    <SearchInput value={query} onChange={setQuery} label="Search or paste a Git address" placeholder="Search or paste a Git address" autoFocus/>
    {address ? <ul aria-label="Repositories to add"><li><Button variant="ghost" disabled={busy} onClick={() => onAdd(address)}><Link2 size={16} aria-hidden="true"/><span>Add this address to {target}</span></Button></li></ul>
      : <Offers offered={offered} error={error} known={new Set(items.map(item => item.remote))} query={query} target={target} busy={busy} onAdd={onAdd}/>}
    <footer><Button asChild size="sm" variant="ghost"><Link href={folders}><FolderOpen aria-hidden="true"/>Use a folder</Link></Button>
      <Button asChild size="sm" variant="ghost"><Link href="/setup/integrations#connectors"><Plug aria-hidden="true"/>Connect a host</Link></Button></footer>
  </>;
}

export function AddRepository({ onAdd, ...shared }) {
  const [open, setOpen] = useState(false);
  const add = (address, more) => { setOpen(false); onAdd(address, more); };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><IconButton label="Add to your Library" icon={Plus}/></PopoverTrigger>
    <PopoverContent align="end" className="library-add" aria-label="Add to your Library"><Choices {...shared} onAdd={add}/></PopoverContent>
  </Popover>;
}
