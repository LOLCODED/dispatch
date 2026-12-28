import { Plug } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { providerIcon } from '@/components/ProviderIcon';
import { useDevices } from '@/lib/devices';

// The logo of an agent, or of a connection as the device that has it describes it.
export function SetupIcon({ kind, id, origin, size = 16 }) {
  const { self, servers } = useDevices(), device = origin ? servers.find(server => server.origin === origin) : self;
  const Icon = kind === 'agent' ? providerIcon(id) : connectorIcon(device?.connections?.find(item => item.id === id)?.icon, Plug);
  return <Icon size={size} aria-hidden="true"/>;
}
