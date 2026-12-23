import { useCallback, useEffect, useState } from 'react';
import { DiffTile } from '@/components/run/DiffTile';
import { Notice } from '@/components/ui/notice';
import { lastSeen, serverOf } from '@/lib/devices';
import { api } from '@/lib/workspace';

const everyMs = 10_000;

// The turn whose files can be read on the device it ran on, or null when this computer may not ask that device.
export function changesOf({ chat, sent, devices }) {
  const running = sent.at(-1), run = running?.progress?.run;
  if (run?.project) return { origin: running.origin, run: run.id, provider: run.provider, status: run.status, working: true };
  const turn = chat?.turns.findLast(item => item.files.length), origin = turn && serverOf(turn.device, devices);
  return origin ? { origin, run: turn.id, provider: turn.provider, status: turn.status, working: false } : null;
}

function useRemoteDiff({ origin, run, status, working }, online) {
  const [diff, setDiff] = useState(null), [error, setError] = useState('');
  const reload = useCallback(() => api('/api/devices/diff', { origin, run }).then(value => { setDiff(value); setError(''); }, failure => setError(failure.message)), [origin, run]);
  useEffect(() => { setDiff(null); setError(''); }, [origin, run]);
  useEffect(() => {
    if (!online) return;
    reload();
    const timer = working && setInterval(reload, everyMs);
    return () => clearInterval(timer);
  }, [online, reload, status, working]);
  return { diff, error, reload };
}

// Read from the other device while it is open here. Nothing of it is kept on this computer.
export function RemoteDiff({ changes, server }) {
  const live = useRemoteDiff(changes, server.online);
  if (!server.online && !live.diff) return <Notice kind="note" title={`${server.name} is offline.`}>{lastSeen(server.seen)}. The changes are on that device and show here once it is back.</Notice>;
  if (live.error && !live.diff) return <Notice kind="note" title="The changes cannot be shown here.">{live.error}</Notice>;
  return <DiffTile run={{ id: changes.run, status: changes.status, provider: changes.provider }} live={live} raw={null}/>;
}
