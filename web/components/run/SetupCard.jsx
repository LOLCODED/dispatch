import { useState } from 'react';
import { Check, Wrench, X } from 'lucide-react';
import { AgentText } from '@/components/AgentText';
import { AgentSetupHere } from '@/components/devices/AgentSetupHere';
import { DeviceIcon } from '@/components/devices/DeviceIcon';
import { SetupIcon } from '@/components/devices/SetupIcon';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { useDevices } from '@/lib/devices';
import { placeOf } from '@/lib/needs.mjs';
import { setupChoices, setupOutcome, setupTitle } from '@/lib/setup.mjs';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import './steer-card.css';

export function SetupCard({ run, request }) {
  const { setup } = request, { kind, id, name, device, origin } = setup, { self, servers } = useDevices(), [open, setOpen] = useState(false), { busy, error, perform } = useAction();
  const answer = choice => perform(() => api(`/api/runs/${run.id}/respond`, { requestId: request.id, answers: { setup: choice } }));
  return <div className="command-turn">
    <AgentText results={false}>{setup.reason}</AgentText>
    <section className="steer-card" aria-label={setupTitle(setup)}>
      <header><SetupIcon kind={kind} id={id} origin={origin}/><strong>{setupTitle(setup)}</strong><span className="steer-where"><DeviceIcon device={origin ? servers.find(server => server.origin === origin) : self}/>{device}</span></header>
      <footer><Button type="button" size="sm" disabled={busy} onClick={() => setOpen(true)}><Wrench aria-hidden="true"/>Set up {name}</Button><span className="grow"/>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => answer(setupChoices.decline)}>{setupChoices.decline}</Button></footer>
    </section>
    <Problem>{error}</Problem>
    {open && <AgentSetupHere id={id} kind={kind} at={placeOf(origin)} place={device} onReady={() => answer(setupChoices.ready)} onClose={() => setOpen(false)}/>}
  </div>;
}

export function SetupRecord({ request }) {
  const [tone, label] = setupOutcome(request), Mark = tone === 'good' ? Check : X;
  return <section className="command-turn work-log" aria-label={`${setupTitle(request.setup)} · ${label}`}>
    <p className="setup-line"><Mark aria-hidden="true" data-tone={tone}/><span>{setupTitle(request.setup)}</span><small>{label}</small></p>
  </section>;
}
