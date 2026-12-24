import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { useBoardAction } from '@/lib/board-actions';
import { navigate, useWorkspace } from '@/lib/workspace';

// What was set aside stays in the chat it came from until it is started or deleted.
export function SavedForLater({ runs }) {
  const { state } = useWorkspace(), { busy, error, send } = useBoardAction();
  const saved = runs.filter(run => run.remaining?.resolution === 'task').map(run => ({ items: run.remaining.items, task: state.tasks?.find(task => task.id === run.remaining.taskId && !task.runId) })).filter(({ task }) => task);
  const start = async task => { const next = await send(`/api/tasks/${task.id}/start`); if (next?.id) navigate(`/runs/${next.id}`); };
  return saved.map(({ task, items }) => <Notice key={task.id} kind="note" title="Saved for later" aria-label="Saved for later" actions={<>
    <NoticeAction kind="note" disabled={busy} onClick={() => start(task)}>Start in a new chat</NoticeAction>
    <NoticeAction kind="note" secondary onClick={() => navigate(`/?task=${task.id}#tasks`)}>Open in All work</NoticeAction>
  </>}><ul className="list-disc pl-4">{items.map(item => <li key={item}>{item}</li>)}</ul><Problem>{error}</Problem></Notice>);
}
