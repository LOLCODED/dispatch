import { useEffect, useState } from 'react';
import { Bot, Download, LogIn, Power, RefreshCw } from 'lucide-react';
import { providerIcons } from '@/components/Connections';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { refresh } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api, navigate } from '@/lib/workspace';

const states = { missing: 'Not installed', connect: 'Installed · turned off', login: 'Not signed in', ready: 'Signed in', native: 'Installed · signs in by itself', error: 'Installed, but it did not answer' };

function Install({ agent, place, onClose }) {
  const { busy, error, perform } = useAction(), installed = agent.state !== 'missing';
  const start = () => perform(async () => { const session = await api('/api/providers/install', { id: agent.id }); refresh(); navigate(`/sessions?open=${session.id}`); });
  return <Modal title={`${installed ? 'Update' : 'Install'} ${agent.name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>{agent.command && <Button disabled={busy} onClick={start}>Run it in a terminal</Button>}</>}>
    {agent.command ? <div className="device-form"><p>This runs {agent.name}’s own installer on {place}, as your user and without administrator rights. It writes to <code>{agent.folder}</code>.</p><pre className="install-command">{agent.command}</pre></div>
      : <p>There is no installer for this system here. Follow its own instructions.</p>}
    <p><a className="underline underline-offset-2" href={agent.guide} target="_blank" rel="noreferrer">{agent.name}’s instructions</a></p>
    <Problem>{error}</Problem>
  </Modal>;
}

function AgentAction({ agent, onInstall, onUpdate, act }) {
  if (agent.state === 'missing') return <Button variant="outline" size="sm" onClick={onInstall}><Download aria-hidden="true"/>Install</Button>;
  const turnOn = () => act(() => api('/api/providers', { id: agent.id, enabled: true }));
  const signIn = () => act(async () => { const session = await api('/api/terminals', { profile: agent.id, access: 'standard', login: true }); navigate(`/sessions?open=${session.id}`); });
  return <>{agent.state === 'connect' && <Button variant="outline" size="sm" onClick={turnOn}><Power aria-hidden="true"/>Turn on</Button>}
    {agent.state === 'login' && <Button variant="outline" size="sm" onClick={signIn}><LogIn aria-hidden="true"/>Sign in</Button>}
    <IconButton label={`Update ${agent.name}`} icon={RefreshCw} size="icon-sm" onClick={onUpdate}/></>;
}

// Agents on the machine this page belongs to. Installing and signing in always happen in a terminal the owner watches.
export function AgentSetup({ place }) {
  const [agents, setAgents] = useState(null), [chosen, choose] = useState(null), { error, perform } = useAction(), load = async () => setAgents(await api('/api/providers/setup'));
  useEffect(() => { perform(load); }, []);
  const act = action => perform(async () => { await action(); refresh(); await load(); });
  return <section className="panel" aria-label={`Agents on ${place}`}><h2>Agents on {place}</h2>
    {!agents && !error && <p className="muted" role="status">Looking for installed agents…</p>}
    <ul className="device-list">{agents?.map(agent => { const Icon = providerIcons[agent.id] ?? Bot; return <li key={agent.id} className="device-row" data-ready={['ready', 'native'].includes(agent.state) || undefined}>
      <Icon aria-hidden="true"/><span><strong>{agent.name}</strong><small>{states[agent.state] ?? agent.state}</small></span><AgentAction agent={agent} act={act} onInstall={() => choose(agent)} onUpdate={() => choose(agent)}/></li>; })}</ul>
    <Problem>{error}</Problem>{chosen && <Install agent={chosen} place={place} onClose={() => choose(null)}/>}
  </section>;
}
