import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { StateMark } from '@/components/work/StateDot';
import { useBoardAction } from '@/lib/board-actions';
import { frameOf } from '@/lib/there.mjs';
import { navigate } from '@/lib/workspace';

function SavedRow({ task, origin }) {
  const { busy, error, send } = useBoardAction();
  const start = async () => { const run = await send(frameOf(origin, `/api/tasks/${task.id}/start`)); if (run?.id) navigate(`/shared/${run.id}`); };
  return <li className="board-row">
    <StateMark state="todo"/>
    <span className="board-title" title={task.title}>{task.title}</span>
    <Button type="button" variant="outline" size="xs" disabled={busy} aria-label={`Start ${task.title}`} onClick={start}>Start<ArrowUpRight aria-hidden="true"/></Button>
    <Problem>{error}</Problem>
  </li>;
}

export function SavedElsewhere({ devices }) {
  return devices.map(({ origin, name, tasks, away }) => away ? <p key={origin} className="muted">{name} is not answering, so its saved work is not listed.</p> :
    tasks.length > 0 && <section key={origin} className="board-group" aria-label={`Saved on ${name}`}>
      <div className="board-group-head"><h2><span className="board-dot state-todo" aria-hidden="true"/>Saved on {name}</h2></div>
      <ul>{tasks.map(task => <SavedRow key={task.id} task={task} origin={origin}/>)}</ul>
    </section>);
}
