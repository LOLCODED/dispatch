import { createContext, useContext, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleSlash, Clock3, FileText, Maximize2, Minimize2, RotateCcw, Square, X } from 'lucide-react';
import { IconButton, Tooltip } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { CommandLine, CommandOutput } from '@/components/ui/command-shell';
import { Problem } from '@/components/ui/notice';
import { SkeletonLines } from '@/components/ui/skeleton';
import { Fold } from '@/components/run/WorkLog';
import { useAction } from '@/lib/use-action';
import { amountText, cardCounts, hasPage, inStrip, isGoing, needsOwner, orderJobs, servesApp, stateText, stripLine } from '@/lib/jobs.mjs';
import { there } from '@/lib/there.mjs';
import { api, useWorkspace } from '@/lib/workspace';
import { duration } from '@/lib/work-steps.mjs';
import './jobs.css';

// The chat gives a way to open an app or a job's page in Live.
export const ShowJob = createContext(null);

const firstRows = 4, seenAfterMs = 10_000, refreshMs = 2000;
const marks = { done: Check, failed: X, lost: X, waiting: Clock3, skipped: CircleSlash, stopped: CircleSlash };
const base = job => `${job.api ?? ''}/api/jobs/${job.id}`;

export function JobMark({ job }) {
  const Icon = marks[job.state];
  return <Tooltip label={stateText(job)}><span className="job-mark" data-state={job.state} role="img" aria-label={stateText(job)}>{Icon ? <Icon aria-hidden="true"/> : <i className="work-live" aria-hidden="true"/>}</span></Tooltip>;
}

function useJobAction(job) {
  const { busy, error, perform } = useAction();
  return { busy, error, act: action => perform(async () => { await api(base(job), { action }); window.dispatchEvent(new Event('dispatch-refresh')); }) };
}

// Read while it is open, so a long log is never sent to a screen that does not show it.
export function useJobDetail(job) {
  const [detail, setDetail] = useState(null), [problem, setProblem] = useState(''), going = isGoing(job);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const read = () => api(base(job), undefined, controller.signal).then(value => { setDetail(value); setProblem(''); }, error => { if (!controller.signal.aborted) setProblem(error.message); }).finally(() => { if (going && !controller.signal.aborted) timer = setTimeout(read, refreshMs); });
    read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job.id, job.api, going]);
  return { detail, problem };
}

function JobLog({ job }) {
  const { detail, problem } = useJobDetail(job);
  if (!detail) return problem ? <Problem>{problem}</Problem> : <SkeletonLines label="Opening the log" lines={3}/>;
  return <div className="command-well job-log"><CommandLine command={detail.command}/>{detail.log ? <CommandOutput>{detail.log}</CommandOutput> : <p>{isGoing(job) ? 'It has not said anything yet.' : 'It said nothing.'}</p>}</div>;
}

export const jobPicture = (job, item) => there(`/api/jobs/${job.id}/picture?name=${encodeURIComponent(item.picture)}`);

// Below an app or a job's page: what it is, its log and its Stop.
export function JobFoot({ job }) {
  const [open, setOpen] = useState(false), { busy, error, act } = useJobAction(job);
  return <footer className="job-foot">
    <div><JobMark job={job}/><span>{job.name}</span>
      <IconButton size="icon-sm" label={open ? 'Hide the log' : 'Show the log'} icon={FileText} aria-expanded={open} onClick={() => setOpen(!open)}/>
      {isGoing(job) && <IconButton size="icon-sm" label={`Stop ${job.name}`} icon={Square} disabled={busy} onClick={() => act('stop')}/>}</div>
    {open && <JobLog job={job}/>}
    <Problem>{error}</Problem>
  </footer>;
}

const tookMs = job => job.finishedAt && job.startedAt ? Date.parse(job.finishedAt) - Date.parse(job.startedAt) : null;

export function JobRow({ job, children }) {
  const show = useContext(ShowJob), [open, setOpen] = useState(false), { busy, error, act } = useJobAction(job), took = tookMs(job), again = !job.watches && (needsOwner(job) || job.state === 'stopped' && !job.withTurn);
  return <li className="job" data-state={job.state}>
    <div><JobMark job={job}/><span className="job-name"><strong title={job.name}>{job.name}</strong>{children}{job.watches && <small>{job.away ? `On ${job.watches}` : 'In another chat'}</small>}{job.problem && <small data-bad={needsOwner(job) || undefined}>{job.problem}</small>}{job.withTurn && isGoing(job) && <small>Ends when the agent is done</small>}</span>
      <small className="job-amount">{amountText(job) || took !== null && duration(took)}</small>
      {show && servesApp(job) && <Button type="button" size="sm" variant="outline" onClick={() => show.open(job)}>Show</Button>}
      {show && !servesApp(job) && hasPage(job) && <IconButton size="icon-sm" label={`Open the page of ${job.name}`} icon={Maximize2} onClick={() => show.open(job)}/>}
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

// One job that has a page: the line opens it, and what it finished last is under it.
function PagedStrip({ job, show }) {
  const { busy, error, act } = useJobAction(job), { tone, title, detail } = stripLine([job]), opened = show.opened === job.id, Icon = tone === 'bad' ? X : Check, items = opened ? [] : (job.items ?? []).filter(item => item.picture), [latest] = job.items ?? [];
  const press = () => opened ? show.close() : show.open(job);
  return <section className="job-strip" aria-label="Background jobs" data-tone={tone}>
    <div className="job-strip-line"><Button type="button" variant="ghost" title={opened ? 'Make it small' : 'Open the page'} aria-expanded={opened} onClick={press}>
      {tone === 'live' ? <i className="work-live" aria-hidden="true"/> : <Icon aria-hidden="true"/>}<strong>{title}</strong>{detail && <small>{detail}</small>}{opened ? <Minimize2 aria-hidden="true"/> : <Maximize2 aria-hidden="true"/>}</Button>
      {isGoing(job) && <IconButton size="icon-sm" label={`Stop ${job.name}`} icon={Square} disabled={busy} onClick={() => act('stop')}/>}
      {needsOwner(job) && <IconButton size="icon-sm" label="I have seen this" icon={Check} disabled={busy} onClick={() => act('seen')}/>}</div>
    {!opened && latest && <div className="job-strip-items">{items.map(item => <img key={item.picture} src={jobPicture(job, item)} alt="" title={item.title}/>)}<span><strong>{latest.title}</strong>{latest.note && <small>{latest.note}</small>}</span></div>}
    <Problem>{error}</Problem>
  </section>;
}

export function JobStrip({ runIds }) {
  const [open, setOpen] = useState(false), show = useContext(ShowJob), jobs = useStripJobs(runIds), idle = !jobs.some(isGoing);
  useSeen(idle && !open ? jobs : []);
  if (!jobs.length) return null;
  if (show && jobs.length === 1 && hasPage(jobs[0])) return <PagedStrip job={jobs[0]} show={show}/>;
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
