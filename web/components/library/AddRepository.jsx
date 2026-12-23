import { useEffect, useState } from 'react';
import { Check, FolderGit2, FolderOpen, Link2, Lock, Plug, Plus } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { SearchInput } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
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
  if (!offered) return <p role="status">Looking at your code hosts…</p>;
  const { rows, more } = offeredView(offered, known, query), hosts = new Map(offered.hosts.map(host => [host.id, host]));
  return <>
    {rows.length > 0 && <ul aria-label="Repositories to add">{rows.map(item => <Offer key={item.remote} item={item} host={hosts.get(item.host)} target={target} busy={busy} onAdd={onAdd}/>)}</ul>}
    {more > 0 && <p>{more} more, keep typing</p>}
    {offered.hosts.length > 0 && !rows.length && query.trim() && <p>Nothing called “{query.trim()}”.</p>}
    {!offered.hosts.length && <p>Connect a code host to pick from your repositories, or paste an address.</p>}
    {offered.hosts.filter(host => host.problem).map(host => <p key={host.id} data-problem="">{host.name}: {host.problem}</p>)}
  </>;
}

function Choices({ items, home, busy, onAdd }) {
  const { offered, error } = useOffered(), [query, setQuery] = useState(''), address = addressIn(query), target = home?.open ? home.name : 'this computer';
  return <>
    <SearchInput value={query} onChange={setQuery} label="Search or paste a Git address" placeholder="Search or paste a Git address" autoFocus/>
    {address ? <ul aria-label="Repositories to add"><li><Button variant="ghost" disabled={busy} onClick={() => onAdd(address)}><Link2 size={16} aria-hidden="true"/><span>Add this address to {target}</span></Button></li></ul>
      : <Offers offered={offered} error={error} known={new Set(items.map(item => item.remote))} query={query} target={target} busy={busy} onAdd={onAdd}/>}
    <footer><Button asChild size="sm" variant="ghost"><Link href="/admin/projects"><FolderOpen aria-hidden="true"/>Use a folder</Link></Button>
      <Button asChild size="sm" variant="ghost"><Link href="/setup/integrations#connectors"><Plug aria-hidden="true"/>Connect a host</Link></Button></footer>
  </>;
}

export function AddRepository({ onAdd, ...shared }) {
  const [open, setOpen] = useState(false);
  const add = address => { setOpen(false); onAdd(address); };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><IconButton label="Add a repository" icon={Plus}/></PopoverTrigger>
    <PopoverContent align="end" className="library-add" aria-label="Add a repository"><Choices {...shared} onAdd={add}/></PopoverContent>
  </Popover>;
}
