import { useCallback, useEffect, useState } from 'react';
import { Orbit, SquareTerminal } from 'lucide-react';
import { providerIcon } from '@/components/ProviderIcon';
import { api } from '@/lib/workspace';

export const terminalProfiles = [['shell', 'Shell'], ['claude', 'Claude Code'], ['codex', 'Codex'], ['grok', 'Grok Build'], ['cursor', 'Cursor'], ['opencode', 'OpenCode'], ['pi', 'Pi']];
export const profileIcon = profile => profile === 'shell' ? SquareTerminal : profile === 'grok' ? Orbit : providerIcon(profile);
export const profileName = profile => terminalProfiles.find(([id]) => id === profile)?.[1] ?? profile;
export const canStart = result => ['ready', 'native'].includes(result?.state);
export const displayName = (result, label) => result.unified ? 'Grok Build / Cursor' : label;

export async function startTerminal(request) {
  const session = await api('/api/terminals', { access: 'standard', ...request });
  window.dispatchEvent(new Event('dispatch-refresh'));
  return session;
}

export function useTerminalProfiles() {
  const [catalog, setCatalog] = useState(null), [error, setError] = useState('');
  const load = useCallback(signal => api('/api/terminals/profiles', undefined, signal).then(setCatalog, () => { if (!signal?.aborted) setError('Could not check which CLIs are here. Try again.'); }), []);
  useEffect(() => { const controller = new AbortController(); load(controller.signal); return () => controller.abort(); }, [load]);
  return { catalog, error };
}
