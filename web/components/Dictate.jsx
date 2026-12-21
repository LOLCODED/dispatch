import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { IconButton } from '@/components/IconButton';

export function Dictate({ disabled, onText, onError, onBusy }) {
  const bridge = globalThis.window?.webkit?.messageHandlers?.dictation;
  const current = useRef(null), [active, setActive] = useState(false);
  const callbacks = useRef();
  callbacks.current = { onText, onError, onBusy };
  useEffect(() => {
    if (!bridge) return;
    function cancel() {
      if (!current.current) return;
      bridge.postMessage({ action: 'cancel', id: current.current }).catch(() => {});
    }
    const visibility = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cancel);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cancel);
      cancel();
      current.current = null;
    };
  }, [Boolean(bridge)]);
  if (!bridge) return null;
  async function toggle() {
    if (current.current) {
      await bridge.postMessage({ action: 'stop', id: current.current }).catch(error => onError(error.message));
      return;
    }
    const id = crypto.randomUUID();
    current.current = id;
    setActive(true);
    onBusy(true);
    onError('');
    try {
      const text = await bridge.postMessage({ action: 'start', id });
      if (current.current === id && text) callbacks.current.onText(text);
    } catch (e) {
      if (current.current === id) callbacks.current.onError(e.message);
    } finally {
      if (current.current === id) {
        current.current = null;
        setActive(false);
        callbacks.current.onBusy(false);
      }
    }
  }
  return <IconButton type="button" label={active ? 'Stop dictation' : 'Dictate on this Mac'} icon={active ? Square : Mic}
    disabled={disabled && !active} aria-pressed={active} onClick={toggle}/>;
}
