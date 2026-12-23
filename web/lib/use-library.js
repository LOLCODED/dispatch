import { useCallback, useEffect, useState } from 'react';
import { refresh } from '@/lib/devices';
import { api } from '@/lib/workspace';

const everyMs = 4000, copyingMs = 1000;

export function useLibrary() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(null);
  const copying = data?.items.some(item => item.job?.state === 'cloning');
  useEffect(() => {
    let stopped = false, timer;
    const look = () => api('/api/library').then(value => { if (!stopped) setData(value); }, failure => { if (!stopped && !data) setError(failure.message); }).finally(() => { if (!stopped) timer = setTimeout(look, copying ? copyingMs : everyMs); });
    if (busy) return;
    look();
    return () => { stopped = true; clearTimeout(timer); };
  }, [copying, busy]);
  const act = useCallback(async (action, id, more) => {
    setBusy(id); setError('');
    try { setData(await api('/api/library', { action, id, ...more })); refresh(); return true; }
    catch (failure) { setError(failure.message); return false; }
    finally { setBusy(null); }
  }, []);
  return { data, error, busy, act, clearError: () => setError('') };
}
