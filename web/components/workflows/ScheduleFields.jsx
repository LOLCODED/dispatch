import { useState } from 'react';
import { Select } from '@/components/Select';
import { Button } from '@/components/ui/button';
import { changeKind, everyChoices, everyLabel, kindOf, monthDaysFrom, monthText, repeatKinds, toggleDay } from '@/lib/schedule-form.mjs';
import { dayNames, scheduleText } from '../../../src/workflow-schedule.mjs';

function Days({ days, change }) {
  return <div className="schedule-days" role="group" aria-label="Days">
    {dayNames.map((name, day) => <Button key={name} type="button" size="sm" variant={days.includes(day) ? 'secondary' : 'outline'} aria-label={name} title={name} aria-pressed={days.includes(day)} onClick={() => change({ days: toggleDay(days, day) })}>{name.slice(0, 2)}</Button>)}
  </div>;
}

function MonthDays({ monthDays, change }) {
  const [text, setText] = useState(() => monthText(monthDays));
  return <label>Days of the month<input aria-label="Days of the month" placeholder="1, 15, last" value={text} aria-invalid={!monthDaysFrom(text) || undefined}
    onChange={event => { setText(event.target.value); const next = monthDaysFrom(event.target.value); if (next) change({ monthDays: next }); }}/></label>;
}

function Between({ between, change }) {
  const [first, last] = between ?? ['', ''], set = pair => change({ between: pair.some(Boolean) ? pair : undefined });
  return <div className="workflow-fields">
    <label>Not before<input aria-label="Not before" type="time" value={first} onChange={event => set([event.target.value, last])}/></label>
    <label>Not after<input aria-label="Not after" type="time" value={last} onChange={event => set([first, event.target.value])}/></label>
  </div>;
}

export function ScheduleFields({ draft, times, change }) {
  const kind = kindOf(draft), choices = [...new Set([...everyChoices, draft.every ?? 60])].sort((a, b) => a - b);
  return <>
    <div className="workflow-fields">
      <label>Repeat<Select aria-label="Repeat" value={kind} onChange={event => change(changeKind(draft, event.target.value))}>
        {kind === 'mixed' && <option value="mixed">{scheduleText({ ...draft, times, until: undefined })}</option>}
        {Object.entries(repeatKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select></label>
      {kind === 'every' ? <label>Every<Select aria-label="Every" value={String(draft.every)} onChange={event => change({ every: Number(event.target.value) })}>
        {choices.map(minutes => <option key={minutes} value={minutes}>{everyLabel(minutes)}</option>)}</Select></label>
        : <label>Local times<input aria-label="Local times" placeholder="09:00, 16:00" value={times.join(',')} onChange={event => change({ times: event.target.value.split(',').map(time => time.trim()) })}/></label>}
    </div>
    {kind === 'days' && <Days days={draft.days} change={change}/>}
    {kind === 'month' && <MonthDays monthDays={draft.monthDays} change={change}/>}
    {kind === 'every' && <Between between={draft.between} change={change}/>}
    {kind === 'weeks' && <div className="workflow-fields">
      <label>Every so many days<input aria-label="Every so many days" type="number" min={2} max={366} value={draft.everyDays} onChange={event => change({ everyDays: Number(event.target.value) })}/></label>
      <label>First day<input aria-label="First day" type="date" value={draft.from ?? ''} onChange={event => change({ from: event.target.value })}/></label></div>}
    <label>Until, if it should stop<input aria-label="Until" type="date" value={draft.until ?? ''} onChange={event => change({ until: event.target.value || undefined })}/></label>
  </>;
}
