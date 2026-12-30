import { SkeletonValue } from '@/components/ui/skeleton';
import { SwitchRow } from '@/components/Switch';
import { Badge } from '@/components/ui/badge';

export function connectionStatus(enabled, connection, busy) {
  if (!enabled) return 'Off';
  if (!connection) return busy ? <SkeletonValue label="Checking"/> : 'Not checked';
  if (!connection.available) return 'Setup needed';
  return connection.authenticated ? 'Connected' : 'Not signed in';
}

export function ConnectionRow({ icon: Icon, name, label = name, setup, enabled, checked = enabled, connection, busy, onToggle, account, perDevice = false, children }) {
  if (perDevice) return <li className="connection-row" data-on={checked || undefined}><div className="switch-row"><div className="switch-text"><span className="connection-name"><Icon aria-hidden="true"/>{label}</span><small>{setup}</small></div>{children}</div></li>;
  return <li className="connection-row" data-on={checked || undefined}>
    <SwitchRow label={<span className="connection-name"><Icon aria-hidden="true"/>{label}</span>} description={enabled && account ? `Signed in as ${account}` : enabled && connection?.detail ? connection.detail : setup} checked={checked} disabled={busy} onChange={onToggle}>
      <Badge variant="outline">{connectionStatus(enabled, connection, busy)}</Badge>
      {children}
    </SwitchRow>
    {enabled && connection?.version && <small className="connection-version">{connection.version}</small>}
  </li>;
}
