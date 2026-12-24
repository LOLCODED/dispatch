import { connectorIcon } from '@/components/ConnectorIcon';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { openScreen, useDevices } from '@/lib/devices';
import { openStarter, startersElsewhere } from '@/lib/starters';
import { useAction } from '@/lib/use-action';
import { useWorkspace } from '@/lib/workspace';
import { Package, Server } from 'lucide-react';

export function StarterEntries() {
  const { state } = useWorkspace(), { servers } = useDevices(), { busy, error, perform } = useAction(), own = state.starters ?? [];
  return <>
    {own.map(({ id, label, icon }) => {
      const Icon = connectorIcon(icon, Package);
      return <Button variant="ghost" key={id} className="chat-more chat-add h-auto justify-start" onClick={() => openStarter(id)}><Icon aria-hidden="true"/>{label}</Button>;
    })}
    {startersElsewhere(servers, own).map(({ id, label, server }) => <Button variant="ghost" key={server.origin + id} className="chat-more chat-add h-auto justify-start" disabled={busy || !server.online} title={server.online ? `Opens ${server.name}, where it is made` : `${server.name} is offline`}
      onClick={() => perform(() => openScreen(server, 'starter'))}><Server aria-hidden="true"/>{label} on {server.name}</Button>)}
    <Problem>{error}</Problem>
  </>;
}
