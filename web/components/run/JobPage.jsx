import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ListVideo } from 'lucide-react';
import { JobFoot, jobPicture, useJobDetail } from '@/components/run/Jobs';
import { Button } from '@/components/ui/button';
import { CommandOutput } from '@/components/ui/command-shell';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { SkeletonLines } from '@/components/ui/skeleton';
import { frameTokens } from '@/lib/frame-appearance';
import { amountText, isGoing, leftText, stateText } from '@/lib/jobs.mjs';
import { there } from '@/lib/there.mjs';
import { useTheme } from '@/lib/theme';
import { useAction } from '@/lib/use-action';
import './job-page.css';

const answerMs = 6000;

function readPicture(job, item) {
  return fetch(jobPicture(job, item)).then(response => response.ok ? response.blob() : Promise.reject(new Error('Not there'))).then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
  }));
}

// The frame has no network, so its pictures are handed to it.
function useHandedItems(job, items) {
  const known = useRef(new Map()), [, drawn] = useState(0);
  useEffect(() => {
    for (const item of items) if (item.picture && !known.current.has(item.picture)) {
      known.current.set(item.picture, null);
      readPicture(job, item).then(data => { known.current.set(item.picture, data); drawn(count => count + 1); }, () => {});
    }
  }, [items]);
  return items.map(item => ({ ...item, picture: known.current.get(item.picture) ?? null }));
}

function OwnPage({ job, items, onBroken, onChat }) {
  const frame = useRef(null), drew = useRef(false), [ready, setReady] = useState(false), { resolved } = useTheme(), handed = useHandedItems(job, items);
  const post = message => frame.current?.contentWindow?.postMessage(message, '*');
  const { name, state, progress, minutesLeft, startedAt, finishedAt, problem } = job, told = JSON.stringify({ name, state, progress, minutesLeft, startedAt, finishedAt, problem, items: handed });
  const receive = useEffectEvent(({ origin, source, data }) => {
    if (origin !== 'null' || source !== frame.current?.contentWindow || data?.dispatch !== 'job') return;
    if (data.type === 'ready') setReady(true);
    if (data.type === 'drawn') drew.current = true;
    if (data.type === 'broken') onBroken(String(data.message).slice(0, 300));
    if (data.type === 'chat' && navigator.userActivation?.isActive && typeof data.text === 'string') onChat(data.text.slice(0, 2000));
  });
  useEffect(() => {
    window.addEventListener('message', receive);
    const timer = setTimeout(() => { if (!drew.current) onBroken('It did not answer.'); }, answerMs);
    return () => { window.removeEventListener('message', receive); clearTimeout(timer); };
  }, []);
  useEffect(() => { if (ready) post({ type: 'appearance', theme: resolved, tokens: frameTokens() }); }, [ready, resolved]);
  useEffect(() => { if (ready) post({ type: 'job', job: JSON.parse(told) }); }, [ready, told]);
  return <iframe ref={frame} className="job-own" title={job.name} sandbox="allow-scripts" src={there(`/api/jobs/${job.id}/page?v=${job.page}`)}/>;
}

function Amount({ job }) {
  const { progress, minutesLeft } = job, going = isGoing(job);
  if (!progress) return <p className="job-figure"><strong>{stateText(job)}</strong></p>;
  const percent = progress.percent, count = progress.done.toLocaleString('en-US');
  return <><p className="job-figure"><strong>{percent ? `${count}%` : count}</strong>{!percent && <span>of {progress.total.toLocaleString('en-US')}{progress.text ? ` ${progress.text}` : ''}</span>}<small>{going ? minutesLeft ? leftText(minutesLeft) : '' : stateText(job)}</small></p>
    <div className="job-bar" role="progressbar" aria-label={amountText(job) || stateText(job)} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}><i style={{ width: `${progress.done / progress.total * 100}%` }}/></div></>;
}

function Items({ job, items }) {
  if (!items.length) return null;
  const pictured = items.some(item => item.picture);
  return <section className="job-items" aria-label="Just finished"><h3>Just finished</h3><ul data-pictured={pictured || undefined}>{items.map((item, index) => <li key={`${items.length - index}-${item.title}`}>
    {pictured && (item.picture ? <img src={jobPicture(job, item)} alt="" loading="lazy"/> : <span className="job-blank" aria-hidden="true"/>)}<strong title={item.title}>{item.title}</strong>{item.note && <small>{item.note}</small>}</li>)}</ul></section>;
}

function StockPage({ job, detail }) {
  const items = detail.items ?? [], quiet = !items.length;
  return <><Amount job={job}/>{job.problem && <Problem>{job.problem}</Problem>}<Items job={job} items={items}/>
    {quiet && detail.log && <div className="command-well job-tail"><CommandOutput>{detail.log}</CommandOutput></div>}</>;
}

export function JobPage({ job, onSay, onChat }) {
  const { detail, problem } = useJobDetail(job), [broken, setBroken] = useState(null), { busy, error, perform } = useAction();
  const own = job.page && broken?.page !== job.page, items = detail?.items;
  const fail = useCallback(message => setBroken({ page: job.page, message }), [job.page]);
  const mend = () => perform(() => onSay(`The page you made for the background job “${job.name}” (${job.id}) stopped working: ${broken.message}\nFix it with dispatch_job page. The job itself is fine, so leave it running.`));
  return <section className="job-page" aria-label={job.name}>
    <div className="job-stage" data-own={own || undefined}>
      {!detail ? problem ? <Problem>{problem}</Problem> : <SkeletonLines label="Opening the job"/> : own ? <OwnPage key={job.page} job={job} items={items} onBroken={fail} onChat={onChat}/> : <>
        {job.page && <Notice kind="caution">The page the agent made for this stopped working. The job is fine.<NoticeAction kind="caution" disabled={busy} onClick={mend}>Ask the agent to fix it</NoticeAction></Notice>}
        <Problem>{error}</Problem><StockPage job={job} detail={detail}/></>}
    </div>
    <JobFoot job={job}/>
  </section>;
}

export function JobPages({ jobs, shown, onShow, ...page }) {
  const job = jobs.find(item => item.id === shown) ?? jobs[0];
  if (!job) return null;
  return <div className="live-many">
    {jobs.length > 1 && <div className="live-names" role="group" aria-label="Background jobs in Live">{jobs.map(item => <Button key={item.id} size="sm" variant={item === job ? 'secondary' : 'ghost'} aria-pressed={item === job} onClick={() => onShow(item.id)}>{item.name}</Button>)}</div>}
    <JobPage key={job.id} job={job} {...page}/>
  </div>;
}
export const jobPagesView = props => ({ title: props.jobs.length === 1 ? 'Job' : 'Jobs', icon: ListVideo, live: props.jobs.some(isGoing), render: () => <JobPages {...props}/> });
