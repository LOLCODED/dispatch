import { Skeleton } from '@/components/ui/skeleton';
import { useRef, useState } from 'react';
import { History, Monitor, Puzzle, Search, TriangleAlert } from 'lucide-react';
import { SearchInput } from '@/components/ListControls';
import { AddRepository } from '@/components/library/AddRepository';
import { RepositoryRow } from '@/components/library/RepositoryRow';
import { MissingRemotes } from '@/components/starters/MissingRemotes';
import { Button } from '@/components/ui/button';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { isHere, libraryView, needOf } from '@/lib/library.mjs';
import { useLibrary } from '@/lib/use-library';
import './library.css';

function Filter({ icon: Icon, label, count, on, onChoose }) {
  return <Button variant="ghost" size="sm" aria-pressed={on} aria-label={count === undefined ? label : `${label}, ${count}`} title={label} onClick={onChoose}><Icon aria-hidden="true"/>{count}</Button>;
}

function Filters({ data, value, onChange }) {
  const { items, home } = data, needs = items.filter(needOf).length, plugins = items.filter(item => item.kind === 'plugin').length;
  return <div className="library-filters" role="group" aria-label="Show">
    <Filter icon={History} label="Recent" on={value === 'recent'} onChoose={() => onChange('recent')}/>
    {home && !home.here && <Filter icon={Monitor} label="On this computer" count={items.filter(isHere).length} on={value === 'here'} onChoose={() => onChange('here')}/>}
    {plugins > 0 && <Filter icon={Puzzle} label="Plugins" count={plugins} on={value === 'plugins'} onChoose={() => onChange('plugins')}/>}
    <Filter icon={TriangleAlert} label="Needs you" count={needs} on={value === 'needs'} onChoose={() => onChange('needs')}/>
  </div>;
}

const headings = { recent: [History, 'Recent'], here: [Monitor, 'On this computer'], plugins: [Puzzle, 'Plugins'], found: [Search, 'Found'] };
function Section({ kind, urgent, rows, ...shared }) {
  if (!rows.length) return null;
  const [Icon, label] = urgent ? [TriangleAlert, 'Needs you'] : headings[kind];
  return <section aria-label={label}><h2 data-urgent={urgent || undefined}><Icon size={14} aria-hidden="true"/>{label}</h2>
    <ul className="library-grid" data-urgent={urgent || undefined}>{rows.map(item => <RepositoryRow key={item.id} item={item} urgent={urgent} {...shared}/>)}</ul></section>;
}

const emptyText = (query, filter) => query ? `Nothing called “${query}”.` : filter === 'needs' ? 'Nothing needs you.' : 'Nothing here yet. Add a repository or a plugin with the plus button.';

// Says what became of the folder, because taking a repository off a device sounds like deleting it.
function TakenOff({ item, onUndo, onDismiss }) {
  return <Notice kind="note" title={`${item.name} is off this computer.`} onDismiss={onDismiss} actions={item.remote && <NoticeAction kind="note" secondary onClick={onUndo}>Undo</NoticeAction>}>{item.kind === 'plugin' ? 'The other profiles on this computer do not have it any more either.' : `Its folder is still in ${item.folder}.`}</Notice>;
}

function Waiting({ error }) {
  return <main className="library-page"><div className="library-box"><header><h1>Library</h1>{!error && <Skeleton className="library-search"/>}</header>
    {error ? <Problem>{error}</Problem> : <div className="library-grid" role="status" aria-label="Looking at your Library">{Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="library-loading"/>)}</div>}</div></main>;
}

export function Library() {
  const { data, error, busy, act, clearError } = useLibrary(), [query, setQuery] = useState(''), [filter, choose] = useState('recent'), [taken, setTaken] = useState(null), bar = useRef(null);
  if (!data) return <Waiting error={error}/>;
  const { needs, rows, more } = libraryView(data.items, { query, filter }), kind = query.trim() ? 'found' : filter;
  const perform = async (action, id, input) => {
    const item = data.items.find(entry => entry.id === id), done = await act(action, id, input);
    setTaken(done && action === 'remove' ? item : null);
  };
  const shared = { data, busy: Boolean(busy), act: perform };
  return <main className="library-page"><div className="library-box">
    <header ref={bar}><h1>Library <small>{data.items.length}</small></h1>
      <SearchInput value={query} onChange={setQuery} label="Find in your Library" placeholder="Find in your Library"/>
      <Filters data={data} value={filter} onChange={choose}/><AddRepository items={data.items} home={data.home} busy={Boolean(busy)} onAdd={(address, more) => perform('add', null, { address, ...more })}/></header>
    {error && <Problem onDismiss={clearError}>{error}</Problem>}
    {taken && <TakenOff item={taken} onUndo={() => perform('bring', taken.id, taken.kind === 'plugin' ? { kind: 'plugin', allow: true } : undefined)} onDismiss={() => setTaken(null)}/>}
    <MissingRemotes/>
    <Section urgent rows={needs} {...shared}/>
    <Section kind={kind} rows={rows} {...shared}/>
    {!needs.length && !rows.length && <p className="library-empty">{emptyText(query.trim(), filter)}</p>}
    {more > 0 && <Button variant="ghost" className="library-more" onClick={() => bar.current.querySelector('input').focus()}><Search aria-hidden="true"/>{query.trim() ? `${more} more, keep typing` : `Search ${more} more`}</Button>}
  </div></main>;
}
