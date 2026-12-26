import { useEffect } from 'react';
import { FlaskConical, RefreshCw, ShieldCheck } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { ChoiceTile, ChoiceTiles } from '@/components/ui/choice-tile';
import { Problem } from '@/components/ui/notice';
import { changeUpdate, useUpdates } from '@/lib/updates';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import './updates.css';

const channels = [['stable', 'Stable', ShieldCheck, 'Finished releases'], ['preview', 'Preview', FlaskConical, 'Every change, as soon as it passes its checks']];

export function VersionChip({ origin }) {
  const row = useUpdates().rows.find(item => item.origin === origin);
  return row ? <span className="version-chip" data-state={row.state}>{row.line}</span> : null;
}

export function VersionChoice() {
  const { own, newest } = useUpdates(), { busy, error, perform } = useAction(), managed = Boolean(own);
  useEffect(() => { if (managed) changeUpdate({ action: 'check' }).catch(() => {}); }, [managed]);
  if (!own) return null;
  const { channel, checkProblem, checkedAt } = own.update, look = () => changeUpdate({ action: 'check' });
  const choose = value => perform(async () => { await api('/api/settings', { key: 'devices.channel', value }); await look(); });
  return <section className="version-choice" aria-label="Versions"><header><h2>Which versions do you want?</h2><IconButton label="Look for a new version" icon={RefreshCw} size="icon-sm" disabled={busy} onClick={() => perform(look)}/></header>
    <ChoiceTiles label="Which versions do you want?">{channels.map(([id, label, icon, hint]) => <ChoiceTile key={id} icon={icon} label={label} hint={hint} on={channel === id} disabled={busy} onPress={() => choose(id)}/>)}</ChoiceTiles>
    <p className="muted" role="status">{channels.find(([id]) => id === channel)[3]}.{checkedAt && !checkProblem && !newest ? ' You have the newest one.' : ''}</p><Problem>{error || checkProblem}</Problem></section>;
}
