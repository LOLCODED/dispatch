import { useState } from 'react';
import { CalendarClock, Check, ChevronDown, CircleCheckBig, Clock3, Laptop, Lock, Server, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar, TimeField } from '@/components/ui/date-time';
import { Checkbox } from '@/components/Checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Problem } from '@/components/ui/notice';
import { JobRows } from '@/components/run/Jobs';
import { useHere } from '@/lib/devices';
import { usePlan } from '@/lib/parked';
import { jobsToWaitFor, stillWaits, waitLeft, waitText } from '@/lib/parked-wait.mjs';
import { useWorkspace } from '@/lib/workspace';
import { atMinutes, minutesOf, whenText } from '@/lib/when.mjs';
import './park-card.css';

const plural = count => `${count} ${count === 1 ? 'step' : 'steps'}`;

const capital = text => text.replace(/^[“]?\p{Ll}/u, letter => letter.toUpperCase());

function WhenPicker({ at, reason, waiting, ends, onChange, onWait }) {
  const { state: { jobs = [] } } = useWorkspace(), [open, setOpen] = useState(false), late = at <= new Date(), label = waiting ? waitText(waiting, jobs) : whenText(at), Icon = waiting ? CircleCheckBig : Clock3;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className="choice-trigger" aria-label={`Change the time: ${label}`}><Icon aria-hidden="true"/><span className="when-label">{label}</span><ChevronDown aria-hidden="true"/></PopoverTrigger>
    <PopoverContent className="when-picker">
      {reason && <p>{reason}</p>}
      {ends.length > 0 && <Button type="button" variant="outline" className="when-ends" aria-pressed={Boolean(waiting)} onClick={() => { onWait(ends); setOpen(false); }}><CircleCheckBig aria-hidden="true"/><span>When {waitText(ends, jobs)}<small>{capital(waitLeft(ends, jobs))}</small></span>{waiting && <Check aria-hidden="true"/>}</Button>}
      <Calendar value={at} onChange={day => onChange(atMinutes(day, minutesOf(at)))}/>
      <div className="when-row"><span>Time</span><TimeField minutes={minutesOf(at)} onChange={minutes => onChange(atMinutes(at, minutes))}/></div>
      <Button type="button" disabled={late} onClick={() => { onChange(at); setOpen(false); }}>{late ? 'That time has passed' : whenText(at)}</Button>
    </PopoverContent>
  </Popover>;
}

function Steps({ steps, on, busy, onToggle, onEarly }) {
  return <ul className="park-steps">{steps.map((step, index) => <li key={index} data-off={!on.includes(index) || undefined}>
    <Checkbox checked={on.includes(index)} onChange={() => onToggle(index)}><span>{step.name}<small>{step.early ? 'Started already' : step.note ?? (step.password ? 'Needs your password' : '')}</small></span></Checkbox>
    {step.password && !step.early && onEarly && <Button type="button" size="sm" variant="ghost" disabled={busy} title="Do this step now, while you are here" onClick={() => onEarly(index)}><Lock aria-hidden="true"/>Run it now</Button>}
  </li>)}</ul>;
}

function Place({ place }) {
  const here = useHere(), Icon = place?.staysOn ? Server : Laptop;
  return <span className="park-place" title={place?.staysOn ? `${place.name} is always on` : `Runs on ${here.said}, if it is on then`}><Icon aria-hidden="true"/>{place?.staysOn ? place.name : here.name}</span>;
}

const inSentence = at => whenText(new Date(at)).replace(/^(?:Today|Tomorrow|Yesterday)/, word => word.toLowerCase());
const momentOf = (plan, jobs) => plan.after ? waitText(plan.after, jobs) : inSentence(plan.at);
const missedBecause = plan => plan.held ? 'your workflows were paused' : plan.busy ? `the chat was working for more than ${plan.after ? 'a day' : 'an hour'}` : 'dispatch was not running';

const oftenMoved = 2, keepsMoving = plan => plan.state === 'due' && plan.moved >= oftenMoved;
const headings = {
  offered: () => 'Park this until', due: plan => keepsMoving(plan) ? 'This keeps moving' : 'It is time', stuck: () => 'I could not start',
  missed: plan => plan.busy ? 'This chat was still busy' : 'This did not run',
};
const details = {
  due: (plan, jobs) => keepsMoving(plan) ? 'What still matters? Tick that, or let it go.' : `You asked me to bring this back ${plan.after ? 'when ' : ''}${momentOf(plan, jobs)}.`, stuck: plan => plan.problem,
  missed: (plan, jobs) => plan.stopped ? 'The background work it waited for was stopped, so nothing has started.' : `It was set for ${plan.after ? 'when ' : ''}${momentOf(plan, jobs)}, but ${missedBecause(plan)}. Nothing has started.`,
};

const nextHour = () => { const at = new Date(); at.setHours(at.getHours() + 1, 0, 0, 0); return at; };

export function ParkCard({ plan, onDone }) {
  const { state: { jobs = [] } } = useWorkspace(), ends = jobsToWaitFor(plan, jobs), [waiting, wait] = useState(plan.after && (plan.state === 'offered' || stillWaits(plan.after, jobs)) ? plan.after : null);
  const offered = plan.state === 'offered', { busy, error, act } = usePlan(plan), [on, setOn] = useState(() => plan.steps.flatMap((step, index) => step.on ? [index] : []));
  const [at, setAt] = useState(() => plan.at ? new Date(plan.at) : nextHour()), [moving, setMoving] = useState(offered || plan.state === 'waiting');
  const toggle = index => setOn(on.includes(index) ? on.filter(item => item !== index) : [...on, index].sort((a, b) => a - b));
  const waits = plan.steps.some((step, index) => step.password && !step.early && on.includes(index)), late = !waiting && at <= new Date(), over = waiting && !stillWaits(waiting, jobs), Mark = offered || plan.state === 'waiting' ? null : plan.state === 'due' ? CalendarClock : TriangleAlert;
  const move = () => { if (late) { const next = new Date(); next.setDate(next.getDate() + 1); setAt(atMinutes(next, minutesOf(at))); } setMoving(true); };
  const park = action => act(action, { ...(waiting ? { after: waiting } : { at: at.toISOString() }), steps: on }).then(done => done && onDone?.());
  return <section className="park-card" aria-label={headings[plan.state]?.(plan) ?? 'Change the plan'} data-state={plan.state}>
    <header>{Mark && <Mark aria-hidden="true"/>}<strong>{moving && !offered ? 'Park until' : headings[plan.state]?.(plan) ?? 'Parked until'}</strong>{moving && <WhenPicker at={at} reason={offered && !plan.after ? plan.reason : ''} waiting={waiting} ends={ends} onWait={wait} onChange={next => { wait(null); setAt(next); }}/>}<span className="grow"/><Place place={plan.place}/></header>
    {!moving && details[plan.state] && <p>{details[plan.state](plan, jobs)}</p>}
    {moving && waiting && <p>{over ? 'It has ended, so this can start now.' : `Starts as soon as it ends${waitLeft(waiting, jobs) && `, ${waitLeft(waiting, jobs)}`}. If something fails, I look into that first.`}</p>}
    <Steps steps={plan.steps} on={on} busy={busy} onToggle={toggle} onEarly={offered ? index => act('step', { steps: [index] }) : null}/>
    <footer>{moving ? <>
      <Button type="button" size="sm" disabled={busy || late || !on.length} onClick={() => park('park')}>{over ? `Do ${plural(on.length)} now` : waits ? 'Start, but wait for my password' : `Do ${plural(on.length)} without me`}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy || late || over} onClick={() => park('remind')}>Just remind me</Button><span className="grow"/>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => offered ? act('decline') : plan.state === 'waiting' ? onDone() : setMoving(false)}>{offered ? 'No thanks' : 'Back'}</Button></> : <>
      <Button type="button" size="sm" disabled={busy || !on.length} onClick={() => act('start', { steps: on })}>{`Do ${plural(on.length)} now`}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={move}>Pick a new time</Button><span className="grow"/>
      <Button type="button" size="sm" variant="ghost" disabled={busy} title="Forget the plan. The chat stays." onClick={() => act('drop')}>Let it go</Button></>}
    </footer>
    <Problem>{error}</Problem>
  </section>;
}

const promise = (plan, here) => plan.mode === 'remind' ? 'I will bring it back then.' : `I will do ${plural(plan.steps.filter(step => step.on).length)} then. ${plan.place?.staysOn ? '' : `Keep ${here.said} on.`}`;

export function ParkedBar({ plan, work = [] }) {
  const { state: { jobs = [] } } = useWorkspace(), here = useHere(), { busy, error, act } = usePlan(plan), left = plan.after && waitLeft(plan.after, jobs), [changing, change] = useState(false), [open, setOpen] = useState(false);
  if (changing) return <ParkCard key={plan.at ?? 'work'} plan={plan} onDone={() => change(false)}/>;
  return <><div className="parked-work" data-open={open && work.length > 0 || undefined}><div className="paused-bar parked-bar" role="status"><Clock3 size={18} aria-hidden="true"/><span><strong>Parked until {momentOf(plan, jobs)}</strong><small>{left && `${capital(left)}. `}{promise(plan, here)}</small></span>
    <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(true)}>Change</Button><Button variant="ghost" size="sm" disabled={busy} onClick={() => act('start')}>Start now</Button>
    {work.length > 0 && <Button variant="ghost" size="icon-sm" aria-expanded={open} aria-label={open ? 'Hide the background jobs' : 'Show the background jobs'} title={open ? 'Hide the background jobs' : 'Show the background jobs'} onClick={() => setOpen(!open)}><ChevronDown aria-hidden="true"/></Button>}</div>
    {open && work.length > 0 && <div className="parked-jobs"><JobRows jobs={work}/><ul className="parked-steps">{plan.steps.filter(step => step.on).map(step => <li key={step.name}><Clock3 aria-hidden="true"/><span>{step.name}<small>Then, in this chat</small></span></li>)}</ul></div>}</div><Problem>{error}</Problem></>;
}
