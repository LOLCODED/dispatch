import { useCallback, useEffect, useState } from 'react';
import { useTaskEntry } from '@/components/run/ChatHandoff';
import { arrived } from '@/lib/changing.mjs';
import { api } from '@/lib/workspace';

const againAfterMs = 1500;

// Reads a file again while the agent works on it. Afterwards only a new turn makes it worth another look.
export function useChangingFile(runId, id, here = true) {
  const [seen, setSeen] = useState({ view: null, fresh: new Set() }), [error, setError] = useState(''), latest = useTaskEntry(runId)?.latest, turn = latest && `${latest.id}:${latest.status}`;
  const take = useCallback(view => { setError(''); setSeen(last => JSON.stringify(last.view) === JSON.stringify(view) ? last : { view, fresh: arrived(last.view, view) }); }, []);
  useEffect(() => {
    if (!here) return;
    const stop = new AbortController();
    let timer;
    const again = () => { if (!stop.signal.aborted) timer = setTimeout(read, againAfterMs); };
    const read = () => api(`/api/runs/${runId}/files/${id}`, undefined, stop.signal).then(view => { take(view); if (view.working) again(); }, failure => { if (stop.signal.aborted) return; setError(failure.message); if (failure.status === 409) again(); });
    read();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [runId, id, here, turn, take]);
  return { ...seen, error, take };
}
