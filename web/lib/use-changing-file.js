import { useCallback, useEffect, useState } from 'react';
import { useTaskEntry } from '@/components/run/ChatHandoff';
import { arrived } from '@/lib/changing.mjs';
import { api } from '@/lib/workspace';

const againAfterMs = 1500;
const files = new Map();

function sharedFile(key) {
  if (!files.has(key)) files.set(key, { turned: 0, readers: new Set() });
  return files.get(key);
}

// Reads a file again while the agent works on it. Afterwards only a new turn makes it worth another look.
export function useChangingFile(runId, id, here = true) {
  const [seen, setSeen] = useState({ view: null, fresh: new Set() }), [error, setError] = useState(''), latest = useTaskEntry(runId)?.latest, turn = latest && `${latest.id}:${latest.status}`, file = sharedFile(`${runId}/${id}`);
  const show = useCallback(view => { setError(''); setSeen(last => JSON.stringify(last.view) === JSON.stringify(view) ? last : { view, fresh: arrived(last.view, view) }); }, []);
  const take = useCallback(view => { file.turned++; for (const reader of file.readers) reader(view); }, [file]);
  useEffect(() => { file.readers.add(show); return () => file.readers.delete(show); }, [file, show]);
  useEffect(() => {
    if (!here) return;
    const stop = new AbortController();
    let timer;
    const again = () => { if (!stop.signal.aborted) timer = setTimeout(() => read(), againAfterMs); };
    const settle = (view, turned) => { if (stop.signal.aborted) return; if (turned !== file.turned) { read(); return; } show(view); if (view.working) again(); };
    const read = (turned = file.turned) => api(`/api/runs/${runId}/files/${id}`, undefined, stop.signal).then(view => settle(view, turned), failure => { if (stop.signal.aborted) return; setError(failure.message); if (failure.status === 409) again(); });
    read();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [runId, id, here, turn, file, show]);
  return { ...seen, error, take };
}
