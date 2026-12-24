import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { StillToCheck } from '@/components/ui/results';
import { useBoardAction } from '@/lib/board-actions';
import { framed } from '@/lib/there.mjs';
import { navigate, useWorkspace } from '@/lib/workspace';

export function useSavedTask(run) {
  const { state } = useWorkspace();
  return run.remaining?.resolution === 'task' ? state.tasks?.find(task => task.id === run.remaining.taskId && !task.runId) : undefined;
}

// A reply's open points once they are set aside: the same list, with the way to pick them up again.
export function SavedForLater({ task, items }) {
  const { busy, error, send } = useBoardAction();
  const start = async () => { const next = await send(`/api/tasks/${task.id}/start`); if (next?.id) navigate(`/runs/${next.id}`); };
  return <StillToCheck title="Saved for later" items={items}>
    <Button size="sm" variant="outline" disabled={busy} onClick={start}>Start in a new chat</Button>
    <Button size="sm" variant="ghost" onClick={() => navigate(framed ? '/#tasks' : `/?task=${task.id}#tasks`)}>Open in All work</Button>
    <Problem>{error}</Problem>
  </StillToCheck>;
}
