import { useCallback, useEffect, useState } from 'react';
import { manages, useDevices } from '@/lib/devices';
import { frameOf } from '@/lib/there.mjs';
import { api } from '@/lib/workspace';

const savedOn = async origin => ((await api(frameOf(origin, '/api/workspace'))).tasks ?? []).filter(task => !task.runId);

// Work saved on the devices this computer manages. It stays there, and is read when someone looks.
export function useSavedElsewhere() {
  const { servers } = useDevices(), managed = servers.filter(server => server.pages && manages(server)), reachable = managed.filter(server => server.online).map(server => server.origin).join();
  const [found, setFound] = useState({});
  const load = useCallback(async () => {
    const origins = reachable.split(',').filter(Boolean), results = await Promise.allSettled(origins.map(savedOn));
    setFound(Object.fromEntries(origins.map((origin, index) => [origin, results[index].value ?? null])));
  }, [reachable]);
  useEffect(() => {
    load();
    window.addEventListener('dispatch-refresh', load);
    return () => window.removeEventListener('dispatch-refresh', load);
  }, [load]);
  return managed.map(server => ({ origin: server.origin, name: server.name, tasks: found[server.origin] ?? [], away: !server.online || found[server.origin] === null }));
}
