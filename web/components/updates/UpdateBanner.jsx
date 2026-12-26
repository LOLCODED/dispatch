import { useState } from 'react';
import { Download, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { startUpdate, useUpdates } from '@/lib/updates';
import { readyRows, updateLabel, updateTitle } from '@/lib/update-view.mjs';
import { useAction } from '@/lib/use-action';
import { UpdateDialog } from './UpdateDialog';
import './updates.css';

export function UpdateBanner() {
  const view = useUpdates(), [open, setOpen] = useState(false), { busy, perform } = useAction();
  if (!['ready', 'updating', 'waiting', 'failed'].includes(view.phase)) return open ? <UpdateDialog view={view} onClose={() => setOpen(false)}/> : null;
  const start = () => { setOpen(true); perform(() => startUpdate(view)); };
  return <section className="update-banner" aria-label="New version"><Sparkles aria-hidden="true"/>
    <div><h2>{updateTitle(view)}</h2><Button type="button" variant="link" size="xs" onClick={() => setOpen(true)}>{view.phase === 'ready' ? 'See what is new' : 'See how it goes'}</Button></div>
    {view.phase === 'ready' && <Button disabled={busy} onClick={start}><Download aria-hidden="true"/>{updateLabel(readyRows(view).length)}</Button>}
    {open && <UpdateDialog view={view} onClose={() => setOpen(false)}/>}
  </section>;
}
