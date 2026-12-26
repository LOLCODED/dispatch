import { CirclePause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { useBoardAction } from '@/lib/board-actions';
import { navigate } from '@/lib/workspace';
import './paused-bar.css';

export const pausedByRestart = run => run.status === 'interrupted' && Boolean(run.sessionId) && !run.supersededBy;

export function PausedBar({ run, itemKey }) {
  const { busy, error, send } = useBoardAction();
  const resume = async () => {
    const next = itemKey ? await send(`/api/board/items/${itemKey}/resume`) : await send(`/api/runs/${run.id}/followup`, { input: 'Continue.' });
    const id = next?.runId ?? next?.id;
    if (id) navigate(`/runs/${id}`);
  };
  return <><div className="paused-bar" role="status">
    <CirclePause size={18} aria-hidden="true"/><span>{itemKey ? 'Paused by you' : 'Paused when dispatch restarted'}</span>
    <Button disabled={busy} onClick={resume}><Play aria-hidden="true"/>Continue</Button>
  </div><Problem>{error}</Problem></>;
}
