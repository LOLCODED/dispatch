import { useEffect, useState } from 'react';
import { AgentWork, stepsAt } from '@/components/devices/AgentWork';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const isReady = agent => ['ready', 'native'].includes(agent.state), firstStep = { missing: 'review', login: 'login' };

// Gets one agent or connection going on this device or another one, without going there. When it already works, there is nothing to do.
export function AgentSetupHere({ id, kind = 'agent', at = '', place, onReady, onClose }) {
  const [agent, setAgent] = useState(null), { error, perform } = useAction(), { source, steps } = stepsAt(at)[kind];
  const load = async () => { const found = (await api(source)).find(item => item.id === id); if (!found) throw new Error(`${place} cannot set this up by itself.`); setAgent(found); return found; };
  const begin = async () => { let found = await load(); if (found.state === 'connect') { await steps.turnOn(found); found = await load(); } if (isReady(found)) { onReady?.(); onClose(); } };
  useEffect(() => { perform(begin); }, []);
  const first = agent && firstStep[agent.state];
  if (error || !first && agent && !isReady(agent)) return <Modal title={`Set up on ${place}`} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Close</Button>}><Problem>{error || `${agent.name} is there, but it did not answer.`}</Problem></Modal>;
  if (!agent) return <Modal title={`Set up on ${place}`} onClose={onClose}><SkeletonRows label={`Asking ${place}`} rows={1} icons/></Modal>;
  return <AgentWork agent={agent} at={at} place={place} first={first ?? 'done'} steps={steps} onChange={load} onClose={() => { if (isReady(agent)) onReady?.(); onClose(); }}/>;
}
