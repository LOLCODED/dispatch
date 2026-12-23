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
// Only a connection with setup steps has something to do on that device’s own page.
const needsSetup = connection => connection?.on && ['missing', 'login'].includes(connection.state);

async function setUp(server, id) {
  const connection = await switchConnection(server.origin, id, true);
  refresh();
  if (needsSetup(connection)) await openScreen(server, 'devices');
}

function rowNote(server, connector, connection) {
  if (connector.added && !connection && server.online) return `Add its folder on ${server.name} to use it there.`;
  return manages(server) ? null : `Only ${server.name} can change this. This computer may not manage it.`;
}

function ServerRow({ server, connector }) {
  const { busy, error, perform } = useAction(), connection = connectionOn(server, connector.id);
  const note = rowNote(server, connector, connection), locked = busy || !connection || !server.online || !manages(server);
  const turn = on => perform(async () => { await switchConnection(server.origin, connector.id, on); refresh(); });
  return <li className="device-connection"><DeviceIcon device={server}/>
    <span><strong>{server.name}</strong>{note && <small>{note}</small>}</span>
    <Badge variant="outline">{connectionText(server, connection, connector.added)}</Badge>
    {needsSetup(connection) && !locked && <Button variant="outline" size="sm" onClick={() => perform(() => openScreen(server, 'devices'))}><Wrench aria-hidden="true"/>Set up</Button>}
    <Switch label={`${connector.name} on ${server.name}`} checked={Boolean(connection?.on)} disabled={locked} onChange={turn}/>
    <Problem>{error}</Problem></li>;
}

// A sign-in belongs to a device, so each one says for itself whether it has it.
export function ConnectionDevices({ connector, here, busy, onToggle }) {
  const { self, servers } = useDevices();
  return <ul className="device-connections" aria-label={`Devices with ${connector.name}`}>
    <li className="device-connection"><DeviceIcon device={self}/><span><strong>{self.name}</strong></span><Badge variant="outline">{here}</Badge>
      <Switch label={`${connector.name} on ${self.name}`} checked={Boolean(connector.enabled)} disabled={busy || !onToggle} onChange={onToggle}/></li>
    {servers.map(server => <ServerRow key={server.origin} server={server} connector={connector}/>)}
  </ul>;
}

// Added connectors that only other devices have. Their code stays there, so all this one can do is switch them.
export function addedElsewhere(servers, catalog) {
  const found = servers.flatMap(server => server.connections ?? []).filter(({ id, added }) => added && !catalog.some(connector => connector.id === id));
  return found.filter((connection, index) => found.findIndex(({ id }) => id === connection.id) === index);
}

const missingOn = (self, server) => (self.connections ?? []).filter(({ id, on }) => on && connectionOn(server, id) && connectionOn(server, id).state !== 'ready');

// Shown where a chat is about to run without something this computer has.
export function MissingConnection({ server }) {
  const { self } = useDevices(), closed = usePreference('desktop.dismissedOffers'), { busy, error, perform } = useAction();
  const keyOf = id => `connection:${id}:${server.origin}`, missing = missingOn(self, server).find(({ id }) => !closed.includes(keyOf(id)));
  if (!server.online || !missing) return null;
  const { on, state } = connectionOn(server, missing.id), Icon = on ? Wrench : Power;
  const why = !on ? 'turned off' : { login: 'not signed in', check: 'not ready' }[state] ?? 'not installed';
  return <Notice kind="caution" title={`${missing.name} is ${why} on ${server.name}`} onDismiss={() => setPreference('desktop.dismissedOffers', [...closed, keyOf(missing.id)])}
    actions={manages(server) && state !== 'check' && <NoticeAction kind="caution" disabled={busy} onClick={() => perform(() => setUp(server, missing.id))}><Icon aria-hidden="true"/>{on ? 'Set up' : 'Turn on'}</NoticeAction>}>
    A chat there cannot use it, even though it is on here.<Problem>{error}</Problem>
  </Notice>;
}
