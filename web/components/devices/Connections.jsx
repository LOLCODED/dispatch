import { Power, Wrench } from 'lucide-react';
import { Switch } from '@/components/Switch';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { connectionOn, connectionText, openScreen, refresh, switchConnection, useDevices } from '@/lib/devices';
import { setPreference, usePreference } from '@/lib/server-preferences';
import { useAction } from '@/lib/use-action';
import { DeviceIcon } from './DeviceIcon';
import './devices.css';

const manages = server => server.access.includes('manage');
const needsSetup = connection => connection?.on && connection.state !== 'ready';

async function setUp(server, id) {
  const { state } = await switchConnection(server.origin, id, true);
  refresh();
  if (state !== 'ready') await openScreen(server, 'devices');
}

function ServerRow({ server, connector }) {
  const { busy, error, perform } = useAction(), connection = connectionOn(server, connector.id);
  const locked = busy || !connection || !server.online || !manages(server);
  const turn = on => perform(async () => { await switchConnection(server.origin, connector.id, on); refresh(); });
  return <li className="device-connection"><DeviceIcon device={server}/>
    <span><strong>{server.name}</strong>{!manages(server) && <small>Only {server.name} can change this. This computer may not manage it.</small>}</span>
    <Badge variant="outline">{connectionText(server, connection)}</Badge>
    {needsSetup(connection) && !locked && <Button variant="outline" size="sm" onClick={() => perform(() => openScreen(server, 'devices'))}><Wrench aria-hidden="true"/>Set up</Button>}
    <Switch label={`${connector.name} on ${server.name}`} checked={Boolean(connection?.on)} disabled={locked} onChange={turn}/>
    <Problem>{error}</Problem></li>;
}

// A sign-in belongs to a device, so each one says for itself whether it has it.
export function ConnectionDevices({ connector, here, busy, onToggle }) {
  const { self, servers } = useDevices();
  return <ul className="device-connections" aria-label={`Devices with ${connector.name}`}>
    <li className="device-connection"><DeviceIcon device={self}/><span><strong>{self.name}</strong></span><Badge variant="outline">{here}</Badge>
      <Switch label={`${connector.name} on ${self.name}`} checked={connector.enabled} disabled={busy} onChange={onToggle}/></li>
    {servers.map(server => <ServerRow key={server.origin} server={server} connector={connector}/>)}
  </ul>;
}

const missingOn = (self, server) => (self.connections ?? []).filter(({ id, on }) => on && connectionOn(server, id) && connectionOn(server, id).state !== 'ready');

// Shown where a chat is about to run without something this computer has.
export function MissingConnection({ server }) {
  const { self } = useDevices(), closed = usePreference('desktop.dismissedOffers'), { busy, error, perform } = useAction();
  const keyOf = id => `connection:${id}:${server.origin}`, missing = missingOn(self, server).find(({ id }) => !closed.includes(keyOf(id)));
  if (!server.online || !missing) return null;
  const { on, state } = connectionOn(server, missing.id), Icon = on ? Wrench : Power;
  const why = !on ? 'turned off' : state === 'login' ? 'not signed in' : 'not installed';
  return <Notice kind="caution" title={`${missing.name} is ${why} on ${server.name}`} onDismiss={() => setPreference('desktop.dismissedOffers', [...closed, keyOf(missing.id)])}
    actions={manages(server) && <NoticeAction kind="caution" disabled={busy} onClick={() => perform(() => setUp(server, missing.id))}><Icon aria-hidden="true"/>{on ? 'Set up' : 'Turn on'}</NoticeAction>}>
    A chat there cannot use it, even though it is on here.<Problem>{error}</Problem>
  </Notice>;
}
