import { useState } from 'react';
import { Check, ChevronRight, RotateCcw, Send, Square, TriangleAlert, X } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { providerIcon } from '@/components/ProviderIcon';
import { Fold } from '@/components/run/WorkLog';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { useDevices } from '@/lib/devices';
import { steerActions, steerEffect, steerOutcome } from '@/lib/steer.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import './steer-card.css';

const icons = { message: Send, stop: Square, stopJob: Square, retryJob: RotateCcw };

function Where({ steer }) {
  const { servers, self } = useDevices(), Provider = steer.cli && providerIcon(steer.cli);
  return <span className="steer-where"><DeviceIcon device={steer.origin ? servers.find(({ origin }) => origin === steer.origin) : self}/>{steer.device}{Provider && <Provider aria-hidden="true"/>}</span>;
}

function Words({ value, editing, onEdit, onChange }) {
  if (editing) return <Textarea aria-label="Message" value={value} maxLength={12000} autoFocus onChange={event => onChange(event.target.value)}/>;
  return <div className="steer-words"><AgentText results={false}>{value}</AgentText><Button type="button" variant="ghost" size="sm" onClick={onEdit}>Edit</Button></div>;
}

export function SteerCard({ run, request }) {
  const { steer } = request, { title, go } = steerActions[steer.action], Icon = icons[steer.action], { busy, error, perform } = useAction();
  const [text, setText] = useState(steer.text ?? ''), [editing, edit] = useState(false), effect = steerEffect(steer), sending = busy || steer.state === 'sending', decline = request.questions[0].options[1];
  const act = () => perform(() => api(`/api/runs/${run.id}/steer`, { requestId: request.id, ...(steer.text && { text }) }));
  const refuse = () => perform(() => api(`/api/runs/${run.id}/respond`, { requestId: request.id, answers: { steer: decline.label } }));
  return <div className="command-turn">
    <AgentText results={false}>{steer.reason}</AgentText>
    <section className="steer-card" aria-label={title(steer)}>
      <header><strong>{title(steer)}</strong><Where steer={steer}/></header>
      {steer.text && <Words value={text} editing={editing} onEdit={() => edit(true)} onChange={setText}/>}
      {effect && <p>{steer.action === 'message' && <TriangleAlert aria-hidden="true"/>}<span>{effect}</span></p>}
      <footer><Button type="button" size="sm" disabled={sending || Boolean(steer.text) && !text.trim()} onClick={act}><Icon aria-hidden="true"/>{sending ? 'One moment' : go}</Button><span className="grow"/>
        <Button type="button" size="sm" variant="ghost" disabled={sending} onClick={refuse}>{decline.label}</Button></footer>
    </section>
    <Problem>{error}</Problem>
  </div>;
}

export function SteerRecord({ request }) {
  const { steer } = request, [tone, label] = steerOutcome(steer, request.status), [open, setOpen] = useState(false), Mark = tone === 'good' ? Check : X;
  return <section className="command-turn work-log" aria-label={`${steerActions[steer.action].title(steer)} · ${label}`}>
    <Button variant="ghost" className="work-line" aria-expanded={open} title={open ? 'Hide the details' : 'Show the details'} onClick={() => setOpen(!open)}>
      <Mark className="drawn" aria-hidden="true" data-tone={tone}/><span>{steerActions[steer.action].title(steer)}</span><small>{label} · {steer.device}</small><ChevronRight aria-hidden="true"/></Button>
    <Fold open={open}><div className="steer-record"><AgentText results={false}>{steer.reason}</AgentText>{steer.text && <div className="steer-words"><AgentText results={false}>{steer.text}</AgentText></div>}</div></Fold>
  </section>;
}
