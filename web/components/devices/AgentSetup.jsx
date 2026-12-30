import { SkeletonRows } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Download, LogIn, LogOut, Plug, Power, RefreshCw } from 'lucide-react';
import { providerIcon } from '@/components/ProviderIcon';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { AgentWork, stepsAt } from './AgentWork';
import { signedInAs, SignOut } from './SignOut';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { refresh } from '@/lib/devices';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const states = { missing: 'Not installed', connect: 'Installed · turned off', login: 'Not signed in', ready: 'Signed in', native: 'Installed · signs in by itself', error: 'Installed, but it did not answer' };

const stateText = item => item.state === 'ready' ? signedInAs(item.account) : states[item.state] ?? item.state;

function SetupAction({ item, updates, onInstall, onSignIn, onSignOut, onTurnOn }) {
  if (item.state === 'missing') return <Button variant="outline" size="sm" onClick={onInstall}><Download aria-hidden="true"/>Install</Button>;
  return <>{item.state === 'connect' && <Button variant="outline" size="sm" onClick={onTurnOn}><Power aria-hidden="true"/>Turn on</Button>}
    {item.state === 'login' && <Button variant="outline" size="sm" onClick={onSignIn}><LogIn aria-hidden="true"/>Sign in</Button>}
    {onSignOut && item.state === 'ready' && <Button variant="ghost" size="sm" onClick={onSignOut}><LogOut aria-hidden="true"/>Sign out</Button>}
    {updates && <IconButton label={`Update ${item.name}`} icon={RefreshCw} size="icon-sm" onClick={onInstall}/>}</>;
}

// Something this machine can have installed and signed in: an agent, or a connection such as a code host.
function SetupList({ title, source, steps, at = '', iconOf, looking, place, updates = false, onItems, children }) {
  const [items, setItems] = useState(null), [chosen, choose] = useState(null), [leaving, leave] = useState(null), { error, perform } = useAction();
  const load = async () => { const found = await api(source); setItems(found); onItems?.(found); };
  useEffect(() => { perform(load); }, []);
  const turnOn = item => perform(async () => { await steps.turnOn(item); refresh(); await load(); });
  if (items && !items.length) return null;
  return <section className="panel" aria-label={title}><h2>{title}</h2>{children}
    {!items && !error && <SkeletonRows icons label={looking}/>}
    <ul className="device-list">{items?.map(item => { const Icon = iconOf(item); return <li key={item.id} className="device-row" data-ready={['ready', 'native'].includes(item.state) || undefined}>
      <Icon aria-hidden="true"/><span><strong>{item.name}</strong><small>{stateText(item)}</small></span>
      <SetupAction item={item} updates={updates} onTurnOn={() => turnOn(item)} onInstall={() => choose({ id: item.id, first: 'review' })} onSignIn={() => choose({ id: item.id, first: 'login' })} onSignOut={steps.signOut && (() => leave(item))}/></li>; })}</ul>
    <Problem>{error}</Problem>{chosen && <AgentWork at={at} agent={items.find(item => item.id === chosen.id)} place={place} first={chosen.first} steps={steps} onChange={load} onClose={() => { choose(null); perform(load); }}/>}
    {leaving && <SignOut agent={leaving} place={place} steps={steps} onDone={async () => { refresh(); await load(); }} onClose={() => leave(null)}/>}
  </section>;
}

// Agents on the machine this page belongs to or, through its address here, on one that this device manages.
export const AgentSetup = ({ place, at = '', onAgents }) => <SetupList title={`Agents on ${place}`} at={at} {...stepsAt(at).agent} iconOf={({ id }) => providerIcon(id)} looking="Looking for installed agents" place={place} updates onItems={onAgents}/>;

export const ConnectionSetup = ({ place }) => <SetupList title={`Connections on ${place}`} {...stepsAt('').connection} iconOf={({ icon }) => connectorIcon(icon, Plug)} looking="Checking connections" place={place}>
  <p className="muted">Agents that run on {place} work with the account you sign in here, within what you allow it.</p>
</SetupList>;
