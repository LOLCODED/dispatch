import { useEffect, useEffectEvent } from 'react';

// Escape ends pointing wherever the focus is. Without this it would pause the agent.
export function useEscape(active, onEscape) {
  const escape = useEffectEvent(onEscape);
  useEffect(() => {
    if (!active) return;
    const key = event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopImmediatePropagation(); escape(); };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active]);
}
