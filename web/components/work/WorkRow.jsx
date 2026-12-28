import { useState } from 'react';
import { ArrowUpRight, Check, CircleDashed, CornerUpLeft, Pencil } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { EditComposer } from '@/components/work/EditComposer';
import { LandingMark } from '@/components/work/LandingMark';
import { StateDot } from '@/components/work/StateDot';
import { EntryTime, SavedImages } from '@/components/work/TaskBoard';
import { groupLooks } from '@/components/work/WorkCounts';
import { useBoardAction } from '@/lib/board-actions';
import { useDevices, useHere } from '@/lib/devices';
import { editTarget } from '@/lib/board.mjs';
import { frameOf } from '@/lib/there.mjs';
import { relativeTime } from '@/lib/status.mjs';
import { Link, navigate } from '@/lib/workspace';

function Mark({ item, folders, busy, send }) {
  if (item.entry) return <StateDot entry={item.entry} folders={folders} busy={busy} onAction={send}/>;
  const { label, icon } = groupLooks[item.group], Icon = item.saved ? CircleDashed : icon;
  return <span className="work-mark" title={label}><Icon size={15} aria-hidden="true"/></span>;
}

function Place({ device }) {
  const { servers } = useDevices(), here = useHere(), known = servers.find(server => server.name === device);
  if (!servers.length) return null;
  return <span className="work-place">{device ? <DeviceIcon device={known ?? {}}/> : <DeviceIcon device={here}/>}<span>{device ?? here.name}</span></span>;
}

function Next({ item, busy, send }) {
  const { entry, saved, title, group, href } = item;
  if (saved) {
    const start = async () => { const run = await send(frameOf(saved.origin, `/api/tasks/${saved.id}/start`)); if (run?.id) navigate(`/shared/${run.id}`); };
    return <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Start ${title}`} onClick={start}>Start</Button>;
  }
  if (entry?.state === 'todo') {
    const review = entry.kind === 'answer', verb = review ? 'Review' : 'Start';
    return <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`${verb} ${title}`} onClick={() => send(`/api/tasks/${item.key}/start`, { review })}>{verb}</Button>;
  }
  return group === 'needs' && href && <Button size="sm" asChild><Link href={href} aria-label={`Answer ${title}`}>Answer<ArrowUpRight aria-hidden="true"/></Link></Button>;
}

const promptOf = ({ entry, saved }) => saved ? { kind: 'tasks', ...saved } : entry && editTarget(entry);

export function WorkRow({ item, folders, selection }) {
  const { busy, error, send } = useBoardAction(), { entry, title, note, href, group } = item, prompt = promptOf(item), [open, setOpen] = useState(false);
  const text = <>{title}{note && <small>{note}</small>}</>, toggle = () => setOpen(!open);
  return <li className="work-row" data-group={group} data-run={entry?.latest?.id}>
    <Mark item={item} folders={folders} busy={busy} send={send}/>
    {entry && <LandingMark entry={entry}/>}
    {href ? <Link href={href} className="work-title">{text}</Link> : <Button type="button" variant="ghost" className="work-title" title="See and edit the prompt" aria-expanded={open} onClick={toggle}><span>{text}</span></Button>}
    {entry && <SavedImages entry={entry}/>}
    {selection && <IconButton label={`Select ${title} ${entry.latest.landable ? 'to land' : 'for a pull request'}`} icon={Check} size="icon-xs" aria-pressed={selection.checked} onClick={() => selection.onChange(!selection.checked)}/>}
    {entry && !entry.latest && entry.sourceRunId && <IconButton label="Open the chat this came from" icon={CornerUpLeft} size="icon-xs" href={`/runs/${entry.sourceRunId}`}/>}
    {prompt && <IconButton label="See and edit the prompt" icon={Pencil} size="icon-xs" aria-expanded={open} disabled={busy} onClick={toggle}/>}
    <span className="work-project">{item.project}</span>
    <Place device={item.device}/>
    <span className="work-time">{entry ? <EntryTime entry={entry}/> : item.at > 0 && relativeTime(new Date(item.at).toISOString())}</span>
    <span className="work-next">{!open && <Next item={item} busy={busy} send={send}/>}</span>
    <Problem>{error}</Problem>
    {open && prompt && <div className="work-prompt"><EditComposer target={prompt} onDone={() => setOpen(false)}/></div>}
  </li>;
}
