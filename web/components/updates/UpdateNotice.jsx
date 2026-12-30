import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, RotateCw, Sparkles, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { changeUpdate, tell, untold, useUpdates } from '@/lib/updates';
import { inSidebar, updateTitle } from '@/lib/update-view.mjs';
import { UpdateDialog } from './UpdateDialog';
import './updates.css';

const kinds = {
  ready: [Sparkles, ({ newest }) => newest.name, 'Update'], waiting: [LoaderCircle, () => 'Waiting for a chat', 'Show'], updating: [LoaderCircle, () => 'Updating', 'Show'],
  failed: [TriangleAlert, () => 'Not updated', 'Show'],
};

// A page opened before the update still runs the old screens. The one that showed the update reloads by itself.
function useNewBuild(build) {
  const first = useRef(null);
  if (build && first.current === null) first.current = build;
  return Boolean(build) && first.current !== build;
}

export function UpdateNotice() {
  const view = useUpdates(), [open, setOpen] = useState(false), outdated = useNewBuild(view.own?.update.build), fresh = untold(view);
  useEffect(() => { if (outdated && open) location.reload(); }, [outdated, open]);
  useEffect(() => { if (fresh && !outdated) { setOpen(true); tell(view); } }, [fresh, outdated, view]);
  const close = () => { setOpen(false); if (['done', 'failed'].includes(view.phase)) changeUpdate({ action: 'dismiss' }).catch(() => {}); };
  const dialog = open && <UpdateDialog view={view} onClose={close}/>;
  if (outdated) return <Row icon={RotateCw} text="dispatch was updated" action="Reload" onClick={() => location.reload()}/>;
  const kind = inSidebar(view) && kinds[view.phase];
  return <>{kind && <Row icon={kind[0]} text={kind[1](view)} title={view.phase === 'ready' ? updateTitle(view) : undefined} action={kind[2]} phase={view.phase} onClick={() => setOpen(true)}/>}{dialog}</>;
}

const Row = ({ icon: Icon, text, title = text, action, phase = 'ready', onClick }) => <Button type="button" variant="ghost" className="update-notice" data-phase={phase} title={title} aria-label={`${title}. ${action}`} onClick={onClick}><Icon size={18} aria-hidden="true"/><span>{text}</span><strong>{action}</strong></Button>;
