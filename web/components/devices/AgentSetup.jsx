import { useEffect, useState } from 'react';
import { Bot, Download, LogIn, Power, RefreshCw } from 'lucide-react';
import { providerIcons } from '@/components/Connections';
import { IconButton } from '@/components/IconButton';
import { AgentWork } from './AgentWork';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { refresh } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const states = { missing: 'Not installed', connect: 'Installed · turned off', login: 'Not signed in', ready: 'Signed in', native: 'Installed · signs in by itself', error: 'Installed, but it did not answer' };

function AgentAction({ agent, onInstall, onSignIn, act }) {
  if (agent.state === 'missing') return <Button variant="outline" size="sm" onClick={onInstall}><Download aria-hidden="true"/>Install</Button>;
  const turnOn = () => act(() => api('/api/providers', { id: agent.id, enabled: true }));
  return <>{agent.state === 'connect' && <Button variant="outline" size="sm" onClick={turnOn}><Power aria-hidden="true"/>Turn on</Button>}
    {agent.state === 'login' && <Button variant="outline" size="sm" onClick={onSignIn}><LogIn aria-hidden="true"/>Sign in</Button>}
    <IconButton label={`Update ${agent.name}`} icon={RefreshCw} size="icon-sm" onClick={onInstall}/></>;
}

// Agents on the machine this page belongs to.
export function AgentSetup({ place, onAgents }) {
  const [agents, setAgents] = useState(null), [chosen, choose] = useState(null), { error, perform } = useAction(), load = async () => { const found = await api('/api/providers/setup'); setAgents(found); onAgents?.(found); };
  useEffect(() => { perform(load); }, []);
  const act = action => perform(async () => { await action(); refresh(); await load(); });
  return <section className="panel" aria-label={`Agents on ${place}`}><h2>Agents on {place}</h2>
    {!agents && !error && <p className="muted" role="status">Looking for installed agents…</p>}
    <ul className="device-list">{agents?.map(agent => { const Icon = providerIcons[agent.id] ?? Bot; return <li key={agent.id} className="device-row" data-ready={['ready', 'native'].includes(agent.state) || undefined}>
      <Icon aria-hidden="true"/><span><strong>{agent.name}</strong><small>{states[agent.state] ?? agent.state}</small></span><AgentAction agent={agent} act={act} onInstall={() => choose({ id: agent.id, first: 'review' })} onSignIn={() => choose({ id: agent.id, first: 'login' })}/></li>; })}</ul>
    <Problem>{error}</Problem>{chosen && <AgentWork agent={agents.find(agent => agent.id === chosen.id)} place={place} first={chosen.first} onChange={load} onClose={() => { choose(null); perform(load); }}/>}
  </section>;
}
