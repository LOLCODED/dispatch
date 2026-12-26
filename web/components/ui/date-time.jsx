import { useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { clockText, monthDays, sameDay, startOfDay, timesFor } from '@/lib/when.mjs';
import './date-time.css';

const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], arrows = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const monthOf = date => new Date(date.getFullYear(), date.getMonth(), 1);

export function Calendar({ value, onChange, now = new Date() }) {
  const [view, setView] = useState(() => monthOf(value)), today = startOfDay(now);
  const turn = step => setView(new Date(view.getFullYear(), view.getMonth() + step, 1));
  const move = event => {
    const step = arrows[event.key];
    if (!step) return;
    event.preventDefault();
    const next = new Date(value.getFullYear(), value.getMonth(), value.getDate() + step), grid = event.currentTarget;
    if (next < today) return;
    onChange(next); setView(monthOf(next));
    requestAnimationFrame(() => grid.querySelector('[aria-pressed=true]')?.focus());
  };
  return <div className="calendar">
    <header><strong aria-live="polite">{view.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
      <IconButton label="Previous month" icon={ChevronLeft} disabled={view <= monthOf(today)} onClick={() => turn(-1)}/><IconButton label="Next month" icon={ChevronRight} onClick={() => turn(1)}/></header>
    <div className="calendar-days" onKeyDown={move}>
      {weekdays.map(day => <span key={day} aria-hidden="true">{day}</span>)}
      {monthDays(view).map(day => <button type="button" key={day.getDate()} style={{ gridColumnStart: day.getDay() + 1 }} disabled={day < today} aria-current={sameDay(day, today) ? 'date' : undefined} aria-pressed={sameDay(day, value)}
        aria-label={day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} onClick={() => onChange(day)}>{day.getDate()}</button>)}
    </div>
  </div>;
}

function TimeChoices({ minutes, onChoose }) {
  const [typed, setTyped] = useState(''), [active, setActive] = useState(0), times = timesFor(typed, minutes);
  const keys = event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && times.length) { event.preventDefault(); setActive((active + step + times.length) % times.length); }
    else if (event.key === 'Enter') { event.preventDefault(); if (times[active] !== undefined) onChoose(times[active]); }
  };
  return <>
    <input autoFocus aria-label="Type a time" placeholder="Any time, like 1:13" autoComplete="off" maxLength={8} value={typed} onKeyDown={keys} onChange={event => { setTyped(event.target.value); setActive(0); }}/>
    {times.map((time, index) => <button type="button" key={time} className="select-option" data-state={time === minutes ? 'checked' : undefined} data-highlighted={(typed || active) && index === active ? '' : undefined} onClick={() => onChoose(time)}>
      {clockText(time)}{time === minutes && <Check size={14} aria-hidden="true"/>}</button>)}
    {!times.length && <p>Try 7, 1:13 or 7 pm</p>}
  </>;
}

export function TimeField({ minutes, onChange, label = 'Time' }) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className="choice-trigger" aria-label={`${label}: ${clockText(minutes)}`}>{clockText(minutes)}<ChevronDown aria-hidden="true"/></PopoverTrigger>
    <PopoverContent align="end" className="time-choices"><TimeChoices minutes={minutes} onChoose={time => { onChange(time); setOpen(false); }}/></PopoverContent>
  </Popover>;
}
