import { SkeletonRows } from '@/components/ui/skeleton';
import { Problem } from '@/components/ui/notice';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUp, Home, Server, FolderOpen, Check } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/Checkbox';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/workspace';

export function FolderBrowser({ onChoose, initialPath = '~', hosted, multiple, initialSelection = [], disabled }) {
  const [selected, select] = useState(initialSelection);
  const toggle = key => select(paths => paths.includes(key) ? paths.filter(item => item !== key) : [...paths, key]);
  const [path, setPath] = useState(initialPath), [target, setTarget] = useState(initialPath), [listing, setListing] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setBusy(true); setError(''); setListing(null);
    api(`/api/folders?path=${encodeURIComponent(target)}`, undefined, controller.signal).then(data => { if (controller.signal.aborted) return; setListing(data); setPath(current => current === target ? data.path : current); }).catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [target]);
  const openFolder = next => { setPath(next); setTarget(next); };
  return <section className="folder-browser" aria-label={hosted ? 'Server folders' : 'Local folders'}>
    <label htmlFor="folder-location">Folder location</label><div className="inline-field"><Input id="folder-location" value={path} onChange={e => setPath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setTarget(path); } }}/><IconButton type="button" label="Go" icon={ArrowRight} variant="outline" onClick={() => setTarget(path)}/></div>
    {listing && <>
      <div className="folder-actions">
        <IconButton type="button" label="Home" icon={Home} onClick={() => openFolder(listing.home)}/>
        <IconButton type="button" label="Server folder" icon={Server} onClick={() => openFolder(listing.cwd)}/>
        <IconButton type="button" label="Up" icon={ArrowUp} disabled={listing.parent === listing.path} onClick={() => openFolder(listing.parent)}/>
      </div>
      <p className="muted break-all">{listing.path}</p>
      <div className="folder-list">
        {listing.folders.map(folder => <div className="folder-entry" key={folder.path}>
          {multiple ? <Checkbox checked={selected.includes(folder.path)} onChange={() => toggle(folder.path)}>{folder.name}</Checkbox>
            : <span>{folder.name}</span>}
          <IconButton type="button" label={`Open ${folder.name}`} icon={FolderOpen} onClick={() => openFolder(folder.path)}/>
        </div>)}
        {!listing.folders.length && <p className="muted">No subfolders.</p>}
      </div>
      {listing.truncated && <p className="muted">First 500 folders shown. Type a path to open another folder.</p>}
      {multiple ? <Checkbox checked={selected.includes(listing.path)} onChange={() => toggle(listing.path)}>Include this folder</Checkbox>
        : <IconButton type="button" label="Choose this folder" icon={Check} variant="outline" onClick={() => onChoose(listing.path)}/>}
    </>}
    {multiple && <div className="folder-actions">
      <Button type="button" disabled={!selected.length || disabled} onClick={() => onChoose(selected)}>Review folders ({selected.length})</Button>
      {selected.length > 0 && <Button type="button" variant="ghost" disabled={disabled} onClick={() => select([])}>Clear selection</Button>}
    </div>}
    {busy && <SkeletonRows label="Reading folders" rows={6}/>}<Problem>{error}</Problem>
  </section>;
}
