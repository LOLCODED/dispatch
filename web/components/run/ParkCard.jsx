import { useState } from 'react';
import { CalendarClock, ChevronDown, Clock3, Laptop, Lock, Server, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar, TimeField } from '@/components/ui/date-time';
import { Checkbox } from '@/components/Checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Problem } from '@/components/ui/notice';
import { usePlan } from '@/lib/parked';
import { atMinutes, minutesOf, whenText } from '@/lib/when.mjs';
import './park-card.css';

const plural = count => `${count} ${count === 1 ? 'step' : 'steps'}`;

function WhenPicker({ at, reason, onChange }) {
  const [open, setOpen] = useState(false), late = at <= new Date();
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className="choice-trigger" aria-label={`Change the time: ${whenText(at)}`}><Clock3 aria-hidden="true"/>{whenText(at)}<ChevronDown aria-hidden="true"/></PopoverTrigger>
    <PopoverContent className="when-picker">
      {reason && <p>{reason}</p>}
      <Calendar value={at} onChange={day => onChange(atMinutes(day, minutesOf(at)))}/>
      <div className="when-row"><span>Time</span><TimeField minutes={minutesOf(at)} onChange={minutes => onChange(atMinutes(at, minutes))}/></div>
      <Button type="button" disabled={late} onClick={() => setOpen(false)}>{late ? 'That time has passed' : whenText(at)}</Button>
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
  const Icon = place?.staysOn ? Server : Laptop;
  return <span className="park-place" title={place?.staysOn ? `${place.name} is always on` : 'Runs on this computer, if it is on then'}><Icon aria-hidden="true"/>{place?.staysOn ? place.name : 'This computer'}</span>;
}

const inSentence = at => whenText(new Date(at)).replace(/^(?:Today|Tomorrow|Yesterday)/, word => word.toLowerCase());
const missedBecause = plan => plan.held ? 'your workflows were paused' : plan.busy ? 'the chat was working for more than an hour' : 'dispatch was not running';

const oftenMoved = 2, keepsMoving = plan => plan.state === 'due' && plan.moved >= oftenMoved;
const headings = {
  offered: () => 'Park this until', due: plan => keepsMoving(plan) ? 'This keeps moving' : 'It is time', stuck: () => 'I could not start',
  missed: plan => plan.busy ? 'This chat was still busy' : 'This did not run',
};
const details = {
  due: plan => keepsMoving(plan) ? 'What still matters? Tick that, or let it go.' : `You asked me to bring this back ${inSentence(plan.at)}.`, stuck: plan => plan.problem,
  missed: plan => `It was set for ${inSentence(plan.at)}, but ${missedBecause(plan)}. Nothing has started.`,
};

export function ParkCard({ plan, onDone }) {
  const offered = plan.state === 'offered', { busy, error, act } = usePlan(plan), [on, setOn] = useState(() => plan.steps.flatMap((step, index) => step.on ? [index] : []));
  const [at, setAt] = useState(() => new Date(plan.at)), [moving, setMoving] = useState(offered || plan.state === 'waiting');
  const toggle = index => setOn(on.includes(index) ? on.filter(item => item !== index) : [...on, index].sort((a, b) => a - b));
  const waits = plan.steps.some((step, index) => step.password && !step.early && on.includes(index)), late = at <= new Date(), Mark = offered ? null : plan.state === 'due' ? CalendarClock : TriangleAlert;
  const move = () => { if (late) { const next = new Date(); next.setDate(next.getDate() + 1); setAt(atMinutes(next, minutesOf(at))); } setMoving(true); };
  const park = action => act(action, { at: at.toISOString(), steps: on }).then(done => done && onDone?.());
  return <section className="park-card" aria-label={headings[plan.state]?.(plan) ?? 'Change the plan'} data-state={plan.state}>
    <header>{Mark && <Mark aria-hidden="true"/>}<strong>{moving && !offered ? 'New time' : headings[plan.state]?.(plan) ?? 'Parked until'}</strong>{moving && <WhenPicker at={at} reason={offered ? plan.reason : ''} onChange={setAt}/>}<span className="grow"/><Place place={plan.place}/></header>
    {!moving && details[plan.state] && <p>{details[plan.state](plan)}</p>}
    <Steps steps={plan.steps} on={on} busy={busy} onToggle={toggle} onEarly={offered ? index => act('step', { steps: [index] }) : null}/>
    <footer>{moving ? <>
      <Button type="button" size="sm" disabled={busy || late || !on.length} onClick={() => park('park')}>{waits ? 'Start, but wait for my password' : `Do ${plural(on.length)} without me`}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy || late} onClick={() => park('remind')}>Just remind me</Button><span className="grow"/>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => offered ? act('decline') : plan.state === 'waiting' ? onDone() : setMoving(false)}>{offered ? 'No thanks' : 'Back'}</Button></> : <>
      <Button type="button" size="sm" disabled={busy || !on.length} onClick={() => act('start', { steps: on })}>{`Do ${plural(on.length)} now`}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={move}>Pick a new time</Button><span className="grow"/>
      <Button type="button" size="sm" variant="ghost" disabled={busy} title="Forget the plan. The chat stays." onClick={() => act('drop')}>Let it go</Button></>}
    </footer>
    <Problem>{error}</Problem>
  </section>;
}

const promise = plan => plan.mode === 'remind' ? 'I will bring it back then.' : `I will do ${plural(plan.steps.filter(step => step.on).length)} then. ${plan.place?.staysOn ? '' : 'Keep this computer on.'}`;

export function ParkedBar({ plan }) {
  const { busy, error, act } = usePlan(plan), [changing, change] = useState(false);
  if (changing) return <ParkCard key={plan.at} plan={plan} onDone={() => change(false)}/>;
  return <><div className="paused-bar parked-bar" role="status"><Clock3 size={18} aria-hidden="true"/><span><strong>Parked until {inSentence(plan.at)}</strong><small>{promise(plan)}</small></span>
    <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(true)}>Change</Button><Button variant="ghost" size="sm" disabled={busy} onClick={() => act('start')}>Start now</Button></div><Problem>{error}</Problem></>;
}
