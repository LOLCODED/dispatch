import { useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { AgentWork, agentSteps } from '@/components/devices/AgentWork';
import { SignOut } from '@/components/devices/SignOut';
import { Button } from '@/components/ui/button';
import { useDevices } from '@/lib/devices';

const steps = { ready: { label: 'Sign out', icon: LogOut }, login: { label: 'Sign in', icon: LogIn } };

export function ProviderSignIn({ agent, onChange }) {
  const [open, setOpen] = useState(null), { self } = useDevices(), place = self?.name ?? 'this device', step = steps[agent?.state];
  const close = () => { setOpen(null); onChange(); };
  return <>
    {step && <Button type="button" variant={agent.state === 'login' ? 'outline' : 'ghost'} size="sm" aria-label={`${step.label} ${agent.state === 'login' ? 'to' : 'of'} ${agent.name}`} onClick={() => setOpen(agent.state)}><step.icon aria-hidden="true"/>{step.label}</Button>}
    {open === 'login' && <AgentWork agent={agent} place={place} first="login" onChange={onChange} onClose={close}/>}
    {open === 'ready' && <SignOut agent={agent} place={place} steps={agentSteps} onDone={onChange} onClose={() => setOpen(null)}/>}
  </>;
}
