import { SkeletonRows, SkeletonValue } from '@/components/ui/skeleton';
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Pager, usePage } from '@/components/ListControls';
import { FreeSpace } from '@/components/storage/FreeSpace';
import { Notice, NoticeAction } from '@/components/ui/notice';
import { api } from '@/lib/workspace';
import { formatBytes } from '../../../src/storage-plan.mjs';

const pageSize = 8, measuringMs = 3000;

function StorageRow({ item, onFree }) {
  const empty = !item.options.some(option => option.bytes), size = item.measuring ? <SkeletonValue label={`Measuring ${item.name}`}/> : formatBytes(item.bytes);
  return <li className="history-row">
    <span className="history-title"><span>{item.name}</span>{item.detail && <small>{item.detail}</small>}</span>
    <span className="history-stats">{size}</span>
    {item.options.length > 0 && <IconButton label={empty ? `Nothing to delete from ${item.name}` : `Free up space from ${item.name}`} icon={Trash2} disabled={empty} onClick={onFree}/>}
  </li>;
}

function Total({ name, storage: { bytes, drive, measuring } }) {
  const free = drive?.freeBytes != null && `${formatBytes(drive.freeBytes)} free on ${drive.separate ? 'that drive, separate from the one above' : 'this disk'}`;
  return <p className="muted">{name} uses {formatBytes(bytes)}{measuring && ' so far'}{drive && <> in <code>{drive.path}</code></>}{free && `; ${free}`}.</p>;
}

function removedText({ item, option, bytes, finished }) {
  if (!finished) return `Still deleting “${option}” of ${item}. Measure again in a minute.`;
  return `Deleted “${option}” of ${item}${bytes === null ? '' : `, ${formatBytes(bytes)}`}.`;
}

function Items({ storage, onFree }) {
  const paged = usePage(storage.items, pageSize);
  return <>
    <ul className="history-list">{paged.items.map(item => <StorageRow key={item.id} item={item} onFree={() => onFree(item)}/>)}</ul>
    <Pager paged={paged} label="Storage pages"/>
    {storage.hidden > 0 && <p className="muted">{storage.hidden} smaller ones are counted but not listed.</p>}
    {!storage.items.length && <p className="muted">Nothing stored yet.</p>}
  </>;
}

function Source({ source, order, onMeasured, onAllowed, onRemoved }) {
  const [storage, setStorage] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(true), [freeing, free] = useState(null), [done, setDone] = useState('');
  const measure = useCallback(async () => {
    setBusy(true); setError('');
    try { const found = await api(`/api/storage/connectors/${source.id}`); setStorage(found); onMeasured(source.id, found.bytes); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }, [source.id]);
  useEffect(() => { measure(); }, [measure]);
  useEffect(() => {
    if (!storage?.measuring || busy || error) return;
    const timer = setTimeout(measure, measuringMs);
    return () => clearTimeout(timer);
  }, [storage, busy, error, measure]);
  const removed = result => { free(null); setDone(removedText(result)); onRemoved(); return measure(); };
  return <section className="panel" id={`storage-${source.id}`} style={{ order }}>
    <div className="section-heading"><h2>{source.name}</h2><IconButton label={`Measure ${source.name} again`} icon={RefreshCw} disabled={busy} onClick={() => { setDone(''); measure(); }}/></div>
    {error ? <Notice kind="problem" title={`${source.name}’s storage could not be read`} actions={<NoticeAction kind="problem" disabled={busy} onClick={measure}>Try again</NoticeAction>}>{error}</Notice>
      : storage ? <><Total name={source.name} storage={storage}/>{storage.measuring && <p className="muted" role="status">Still measuring. The rest fills in by itself.</p>}<Items storage={storage} onFree={free}/></> : <><p className="muted">This can take up to a minute.</p><SkeletonRows label={`Measuring ${source.name}`}/></>}
    {done && <Notice kind="note" onDismiss={() => setDone('')}>{done}</Notice>}
    {freeing && <FreeSpace source={source} item={freeing} onAllowed={onAllowed} onRemoved={removed} onClose={() => free(null)}/>}
  </section>;
}

// Each connector is measured on its own, so a slow or broken one never holds up the rest of the page.
export function ConnectorStorage({ onRemoved }) {
  const [sources, setSources] = useState([]), [sizes, setSizes] = useState({});
  const load = useCallback(() => api('/api/storage/connectors').then(setSources, () => {}), []);
  useEffect(() => { load(); }, [load]);
  const ranked = sources.map(({ id }) => id).sort((a, b) => (sizes[b] ?? 0) - (sizes[a] ?? 0));
  if (!sources.length) return null;
  return <div className="connector-storage">{sources.map(source => <Source key={source.id} source={source} order={ranked.indexOf(source.id)}
    onMeasured={(id, bytes) => setSizes(current => ({ ...current, [id]: bytes }))} onAllowed={load} onRemoved={onRemoved}/>)}</div>;
}
