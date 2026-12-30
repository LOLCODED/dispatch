import { actionEffects } from '@/lib/connector-action.mjs';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Folder, FolderPlus, Ticket, Trash2, X } from 'lucide-react';
import { providerIcon } from '@/components/ProviderIcon';
import { ConnectionRow, connectionStatus } from '@/components/ConnectionRow';
import { addedElsewhere, ConnectionDevices } from '@/components/devices/Connections';
import { connectorIcon } from '@/components/ConnectorIcon';
import { IconButton } from '@/components/IconButton';
import { FolderBrowser } from '@/components/FolderBrowser';
import { SwitchRow } from '@/components/Switch';
import { ProviderSignIn } from '@/components/ProviderSignIn';
import { useDevices } from '@/lib/devices';
import { providers } from '@/lib/providers.mjs';
import { api, useWorkspace } from '@/lib/workspace';

export const agentProviders = providers.filter(provider => provider.id !== 'local-models');

const refreshWorkspace = () => window.dispatchEvent(new Event('dispatch-refresh'));

// Action lists and settings load only where they are shown; the workspace poll carries names alone.
export function useConnectorCatalog() {
  const [catalog, setCatalog] = useState([]);
  useEffect(() => {
    const load = () => api('/api/connectors').then(setCatalog).catch(() => {});
    load(); window.addEventListener('dispatch-refresh', load);
    return () => window.removeEventListener('dispatch-refresh', load);
  }, []);
  return catalog;
}

export function useConnections(perform) {
  const [connections, setConnections] = useState(null), [catalog, setCatalog] = useState(null);
  const load = async () => setConnections(await api('/api/connections'));
  const check = () => perform(load);
  useEffect(() => { check(); }, []);
  const toggle = (id, enabled) => perform(async () => {
    await api('/api/providers', { id, enabled });
    if (enabled) { await load(); setCatalog(await api('/api/models/refresh', {})); }
    else setCatalog(null);
    refreshWorkspace();
  });
  const saveEndpoints = endpoints => perform(async () => {
    await api('/api/local-endpoints', { endpoints });
    refreshWorkspace();
    await load(); setCatalog(await api('/api/models/refresh', {}));
    return true;
  });
  const chooseLocalAgent = agent => perform(async () => { await api('/api/local-agent', { agent }); refreshWorkspace(); await load(); });
  const toggleConnector = (id, enabled) => perform(async () => { await api('/api/connectors', { id, enabled }); refreshWorkspace(); await load(); });
  const setConnectorAction = (id, action, enabled) => perform(async () => { await api('/api/connectors', { id, actions: { [action]: enabled } }); refreshWorkspace(); });
  return { connections, catalog, setCatalog, check, reload: load, toggle, saveEndpoints, chooseLocalAgent, toggleConnector, setConnectorAction };
}

function useAccounts(connections) {
  const { state } = useWorkspace(), [accounts, setAccounts] = useState([]);
  const load = async () => setAccounts(await api('/api/providers/setup'));
  useEffect(() => { if (state.desktop) load().catch(() => {}); }, [state.desktop, connections]);
  return { accounts, load };
}

export function ProviderList({ connections, busy, onToggle, onChange }) {
  const { state } = useWorkspace(), { accounts, load } = useAccounts(connections);
  return <ul className="row-list connection-list">{agentProviders.map(provider => <ConnectionRow key={provider.id} icon={providerIcon(provider.id)} name={provider.name} setup={provider.setup} enabled={state.providerSettings?.[provider.id] === true} connection={connections?.[provider.id]} busy={busy} onToggle={enabled => onToggle(provider.id, enabled)} account={accounts.find(({ id }) => id === provider.id)?.account}>
    <ProviderSignIn agent={accounts.find(({ id }) => id === provider.id)} onChange={async () => { await load(); await onChange?.(); }}/></ConnectionRow>)}</ul>;
}

function ConnectorActions({ connector, busy, onAction }) {
  return <ul className="row-list connector-actions">{connector.actions.map(action => <li key={action.id} className="nested">
    <SwitchRow label={action.label} description={[...actionEffects(action), action.access === 'write' ? 'Writes outside dispatch.' : 'Reads only.'].filter(Boolean).join(' ')} checked={action.enabled} disabled={busy} onChange={enabled => onAction(connector.id, action.id, enabled)}/>
  </li>)}</ul>;
}

function TicketConnection({ id }) {
  const { state } = useWorkspace();
  const source = state.ticketSources?.find(s => s.id === id);
  const [draft, setDraft] = useState(null), [status, report] = useState('');
  if (!source?.fields.length) return null;
  const values = draft ?? source.values;
  async function save() {
    try {
      await api('/api/settings', { key: 'connectors.' + id + '.queue', value: Object.fromEntries(Object.entries(values).filter(([,v]) => v)) });
      window.dispatchEvent(new Event('dispatch-refresh'));
      report('Connection saved. Workflow modes unchanged.');
    } catch (error) { report(error.message); }
  }
  return <section className="ticket-connection">
    <h3>Shared ticket connection</h3>
    <p className="muted">Use this connection without a repository. Leave blank to use existing connections.</p>
    {source.fields.map(field => <label key={field.key}>{field.label}
      <input value={values[field.key] ?? ''} maxLength={200} onChange={event => {
        report('');
        setDraft({ ...values, [field.key]: event.target.value.trimStart() });
      }}/>
    </label>)}
    <button type="button" disabled={!draft} onClick={save}>Save connection</button>
    {status && <small role="status">{status}</small>}
  </section>;
}

function ConnectorRow({ connector, connection, busy, onToggle, onAction }) {
  const [open, setOpen] = useState(false), icon = useMemo(() => connectorIcon(connector.icon, Ticket), [connector.icon]), added = !connector.builtIn, perDevice = useDevices().servers.length > 0 && (connector.setup || added);
  return <>
    <ConnectionRow perDevice={perDevice} icon={icon} name={connector.name} setup={connector.description ?? `${connector.name} connector.`} enabled={connection?.enabled ?? connector.enabled} checked={connector.enabled} connection={connection} busy={busy} onToggle={onToggle}>
      {onAction && <IconButton label={open ? `Hide what ${connector.name} can do` : `Show what ${connector.name} can do`} icon={ChevronDown} aria-expanded={open} className="disclosure" data-open={open || undefined} onClick={() => setOpen(!open)}/>}
    </ConnectionRow>
    {perDevice && <li><ConnectionDevices connector={{ ...connector, added }} here={connectionStatus(connection?.enabled ?? connector.enabled, connection, busy)} busy={busy} onToggle={onToggle}/></li>}
    {open && <li><TicketConnection id={connector.id}/><ConnectorActions connector={connector} busy={busy} onAction={onAction}/><p className="muted">These are the defaults for every repository; a repository can switch an action off or on for itself under Extras.</p></li>}
  </>;
}

function ElsewhereRow({ connection }) {
  const icon = useMemo(() => connectorIcon(connection.icon, Ticket), [connection.icon]);
  return <><ConnectionRow perDevice icon={icon} name={connection.name} setup="Added on another device. Its code runs only there."/><li><ConnectionDevices connector={{ ...connection, enabled: false }} here="Not added"/></li></>;
}

export function ConnectorList({ connections, busy, onToggle, onAction }) {
  const catalog = useConnectorCatalog(), { servers } = useDevices();
  return <ul className="row-list connection-list">{catalog.map(connector => <ConnectorRow key={connector.id} connector={connector} connection={connections?.connectors?.[connector.id]} busy={busy} onToggle={enabled => onToggle(connector.id, enabled)} onAction={onAction}/>)}{addedElsewhere(servers, catalog).map(connection => <ElsewhereRow key={connection.id} connection={connection}/>)}</ul>;
}

const pluginDetail = plugin => plugin.error ? `Did not load: ${plugin.error}` : plugin.loaded ? plugin.path : `Not loaded · ${plugin.path}`;
const folderName = path => path.split('/').filter(Boolean).at(-1) ?? path;

function AddedConnector({ plugin, busy, onRemove }) {
  const name = plugin.name ?? folderName(plugin.path);
  return <li className="added-connector">
    <Folder size={14} aria-hidden="true"/>
    <div className="switch-text"><span>{name}</span><small className="break-all" data-failed={plugin.error ? true : undefined}>{pluginDetail(plugin)}</small></div>
    {plugin.id && <IconButton label={`Remove ${name}`} icon={Trash2} disabled={busy} onClick={onRemove}/>}
  </li>;
}

export function ConnectorFolders({ busy, perform, onChange }) {
  const [plugins, setPlugins] = useState([]), [browse, setBrowse] = useState(false);
  const load = async () => setPlugins(await api('/api/connectors/plugins'));
  useEffect(() => { perform(load); }, []);
  const changed = async () => { refreshWorkspace(); await load(); await onChange?.(); };
  const add = path => perform(async () => { await api('/api/connectors/plugins', { path }); setBrowse(false); await changed(); });
  const remove = plugin => perform(async () => { await api(`/api/connectors/plugins/${plugin.id}/remove`, {}); await changed(); });
  return <div className="connector-folders">
    <div className="setting-row"><span>Added connectors</span><IconButton label={browse ? 'Close folder browser' : 'Add a connector folder'} icon={browse ? X : FolderPlus} aria-expanded={browse} disabled={busy} onClick={() => setBrowse(!browse)}/></div>
    {browse && <FolderBrowser onChoose={add}/>}
    {plugins.length > 0 && <ul className="row-list">{plugins.map(plugin => <AddedConnector key={plugin.path} plugin={plugin} busy={busy} onRemove={() => remove(plugin)}/>)}</ul>}
  </div>;
}
