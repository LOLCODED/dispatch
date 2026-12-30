import { createContext, useContext, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleSlash, Clock3, FileText, RotateCcw, Square, X } from 'lucide-react';
import { IconButton, Tooltip } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { CommandLine, CommandOutput } from '@/components/ui/command-shell';
import { Problem } from '@/components/ui/notice';
import { SkeletonLines } from '@/components/ui/skeleton';
import { Fold } from '@/components/run/WorkLog';
import { useAction } from '@/lib/use-action';
import { amountText, cardCounts, inStrip, isGoing, needsOwner, orderJobs, servesApp, stateText, stripLine } from '@/lib/jobs.mjs';
import { api, useWorkspace } from '@/lib/workspace';
import { duration } from '@/lib/work-steps.mjs';
import './jobs.css';

// The chat that shows apps gives a way to open one.
export const ShowApp = createContext(null);

const firstRows = 4, seenAfterMs = 10_000, refreshMs = 2000;
const marks = { done: Check, failed: X, lost: X, waiting: Clock3, skipped: CircleSlash, stopped: CircleSlash };
const base = job => `${job.api ?? ''}/api/jobs/${job.id}`;

export function JobMark({ job }) {
  const Icon = marks[job.state];
  return <Tooltip label={stateText(job)}><span className="job-mark" data-state={job.state} role="img" aria-label={stateText(job)}>{Icon ? <Icon aria-hidden="true"/> : <i className="work-live" aria-hidden="true"/>}</span></Tooltip>;
}

export function useJobAction(job) {
  const { busy, error, perform } = useAction();
  return { busy, error, act: action => perform(async () => { await api(base(job), { action }); window.dispatchEvent(new Event('dispatch-refresh')); }) };
}

// Read while it is open, so a long log is never sent to a screen that does not show it.
export function JobLog({ job }) {
  const [detail, setDetail] = useState(null), [problem, setProblem] = useState(''), going = isGoing(job);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const read = () => api(base(job), undefined, controller.signal).then(value => { setDetail(value); setProblem(''); }, error => { if (!controller.signal.aborted) setProblem(error.message); }).finally(() => { if (going && !controller.signal.aborted) timer = setTimeout(read, refreshMs); });
    read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job.id, job.api, going]);
  if (!detail) return problem ? <Problem>{problem}</Problem> : <SkeletonLines label="Opening the log" lines={3}/>;
  return <div className="command-well job-log"><CommandLine command={detail.command}/>{detail.log ? <CommandOutput>{detail.log}</CommandOutput> : <p>{going ? 'It has not said anything yet.' : 'It said nothing.'}</p>}</div>;
}

const tookMs = job => job.finishedAt && job.startedAt ? Date.parse(job.finishedAt) - Date.parse(job.startedAt) : null;

export function JobRow({ job, children }) {
  const showApp = useContext(ShowApp), [open, setOpen] = useState(false), { busy, error, act } = useJobAction(job), took = tookMs(job), again = !job.watches && (needsOwner(job) || job.state === 'stopped' && !job.withTurn);
  return <li className="job" data-state={job.state}>
    <div><JobMark job={job}/><span className="job-name"><strong title={job.name}>{job.name}</strong>{children}{job.watches && <small>{job.away ? `On ${job.watches}` : 'In another chat'}</small>}{job.problem && <small data-bad={needsOwner(job) || undefined}>{job.problem}</small>}{job.withTurn && isGoing(job) && <small>Ends when the agent is done</small>}</span>
      <small className="job-amount">{amountText(job) || took !== null && duration(took)}</small>
      {showApp && servesApp(job) && <Button type="button" size="sm" variant="outline" onClick={() => showApp(job.id)}>Show</Button>}
      {again && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => act('retry')}><RotateCcw aria-hidden="true"/>Try again</Button>}
      {!job.withTurn && !job.watches && <IconButton size="icon-sm" label={open ? 'Hide the log' : 'Show the log'} icon={FileText} aria-expanded={open} onClick={() => setOpen(!open)}/>}
      {!job.withTurn && isGoing(job) && <IconButton size="icon-sm" label={job.watches ? `Stop watching ${job.name}` : `Stop ${job.name}`} icon={Square} disabled={busy} onClick={() => act('stop')}/>}
      {needsOwner(job) && <IconButton size="icon-sm" label="I have seen this" icon={Check} disabled={busy} onClick={() => act('seen')}/>}</div>
    {open && <JobLog job={job}/>}
    <Problem>{error}</Problem>
  </li>;
}

export function JobRows({ jobs, first = firstRows, describe }) {
  const [all, showAll] = useState(false), ordered = orderJobs(jobs), hidden = all ? 0 : Math.max(0, ordered.length - first);
  return <><ul className="jobs">{ordered.slice(0, ordered.length - hidden).map(job => <JobRow key={job.id} job={job}>{describe?.(job)}</JobRow>)}</ul>
    {ordered.length > first && <Button type="button" variant="ghost" size="sm" className="jobs-more" onClick={() => showAll(!all)}>{all ? 'Show fewer' : `Show ${hidden} more`}</Button>}</>;
}

// Finished jobs leave by themselves once they had a moment on screen. A failure waits for someone.
function useSeen(jobs) {
  const ids = jobs.filter(job => job.state === 'done' && !job.withTurn).map(job => job.id).join();
  useEffect(() => {
    if (!ids) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      clearInterval(timer);
      Promise.all(ids.split(',').map(id => api(`/api/jobs/${id}`, { action: 'seen' }).catch(() => {}))).then(() => window.dispatchEvent(new Event('dispatch-refresh')));
    }, seenAfterMs);
    return () => clearInterval(timer);
  }, [ids]);
}

const useStripJobs = runIds => (useWorkspace().state.jobs ?? []).filter(job => runIds.includes(job.runId) && inStrip(job));

// What a parked chat waits for goes into the bar that says so. Trouble keeps a line of its own.
export function useParkedJobs(plan, runIds) {
  const jobs = useStripJobs(runIds);
  return plan?.state === 'waiting' && plan.after && !jobs.some(needsOwner) ? jobs : [];
}

export function JobStrip({ runIds }) {
  const [open, setOpen] = useState(false), jobs = useStripJobs(runIds), idle = !jobs.some(isGoing);
  useSeen(idle && !open ? jobs : []);
  if (!jobs.length) return null;
  const { tone, title, detail } = stripLine(jobs), Icon = tone === 'bad' ? X : Check;
  return <section className="job-strip" aria-label="Background jobs" data-tone={tone}>
    <Button type="button" variant="ghost" aria-expanded={open} title={open ? 'Hide the background jobs' : 'Show the background jobs'} onClick={() => setOpen(!open)}>
      {tone === 'live' ? <i className="work-live" aria-hidden="true"/> : <Icon aria-hidden="true"/>}<strong>{title}</strong>{detail && <small>{detail}</small>}<ChevronDown aria-hidden="true"/></Button>
    {open && <div className="job-strip-body"><JobRows jobs={jobs}/></div>}
  </section>;
}

function Segments({ jobs }) {
  const { done, bad, running, idle } = cardCounts(jobs), [only] = jobs, share = jobs.length === 1 && only.progress ? only.progress.done / only.progress.total : null;
  if (share !== null) return <div className="job-bar" aria-hidden="true"><i style={{ width: `${share * 100}%` }}/></div>;
  if (jobs.length < 2) return null;
  const parts = [['done', done], ['bad', bad], ['running', running], ['idle', idle]].flatMap(([tone, count]) => Array.from({ length: count }, (_, index) => ({ tone, index })));
  return <div className="job-segments" aria-hidden="true">{parts.map(({ tone, index }) => <i key={tone + index} data-tone={tone}/>)}</div>;
}

// Stays where the job began. Once everything worked it is one line, like the rest of the work.
export function JobCard({ card }) {
  const { jobs, title } = card, counts = cardCounts(jobs), quiet = !counts.going && !jobs.some(needsOwner), [open, setOpen] = useState(false), many = jobs.length > 1, Icon = counts.bad ? X : counts.done ? Check : CircleSlash;
  if (quiet) return <section className="work-log" aria-label={title}>
    <Button variant="ghost" className="work-line" aria-expanded={open} title={open ? 'Hide this job' : 'Show this job'} onClick={() => setOpen(!open)}><Icon className="drawn" aria-hidden="true" data-tone={counts.bad ? 'bad' : counts.done ? 'good' : 'quiet'}/><span>{title}</span><small>{many ? `${counts.done} of ${jobs.length} worked` : stateText(jobs[0])}</small><ChevronRight aria-hidden="true"/></Button>
    <Fold open={open}><JobRows jobs={jobs}/></Fold></section>;
  return <section className="job-card" aria-label={title}>
    {many && <header><strong>{title}</strong><small>{counts.done} of {jobs.length} done</small></header>}
    <Segments jobs={jobs}/>
    <JobRows jobs={jobs} describe={job => job.progress?.text && isGoing(job) && <small>{job.progress.text}</small>}/>
  </section>;
}
