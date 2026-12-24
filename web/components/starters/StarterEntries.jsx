import { connectorIcon } from '@/components/ConnectorIcon';
import { Button } from '@/components/ui/button';
import { useDevices } from '@/lib/devices';
import { openStarter, startersElsewhere } from '@/lib/starters';
import { useWorkspace } from '@/lib/workspace';
import { Package, Server } from 'lucide-react';

export function StarterEntries() {
  const { state } = useWorkspace(), { servers } = useDevices(), own = state.starters ?? [];
  return <>
    {own.map(({ id, label, icon }) => {
      const Icon = connectorIcon(icon, Package);
      return <Button variant="ghost" key={id} className="chat-more chat-add h-auto justify-start" onClick={() => openStarter(id)}><Icon aria-hidden="true"/>{label}</Button>;
    })}
    {startersElsewhere(servers, own).map(({ id, label, server }) => <Button variant="ghost" key={server.origin + id} className="chat-more chat-add h-auto justify-start" disabled={!server.online} title={server.online ? `Makes it on ${server.name}` : `${server.name} is offline`}
      onClick={() => openStarter(id, server.origin)}><Server aria-hidden="true"/>{label} on {server.name}</Button>)}
  </>;
}
