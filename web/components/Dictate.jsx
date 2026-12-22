import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Square, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { lacksDictation } from '@/lib/shell.mjs';

const missingBridge = 'Dictation needs the Mac app. Open a local Dispatch profile on this Mac and try again.';
const failure = error => error?.message || (typeof error === 'string' && error) || 'Dictation lost its connection. Reopen this window and try again.';

export function Dictate({ disabled, onText, onError, onBusy }) {
  const bridge = globalThis.window?.webkit?.messageHandlers?.dictation;
  const current = useRef(null), [active, setActive] = useState(false);
  const callbacks = useRef();
  callbacks.current = { onText, onError, onBusy };

  function reset() {
    current.current = null;
    setActive(false);
    callbacks.current.onBusy(false);
  }
  async function cancel() {
    const attempt = current.current;
    if (!attempt) return;
    // Invalidate the reply first. A late transcript must never enter another draft.
    reset();
    try { await attempt.bridge.postMessage({ action: 'cancel', id: attempt.id }); }
    catch (error) { if (!current.current) callbacks.current.onError(failure(error)); }
  }
  useEffect(() => {
    if (!active) return;
    const visibility = () => { if (document.hidden) cancel(); };
    const escape = event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('keydown', escape, true);
      cancel();
    };
  }, [active]);
  useEffect(() => { if (disabled) cancel(); }, [disabled]);

  async function toggle() {
    const attempt = current.current;
    if (attempt) {
      if (attempt.stopping) return;
      attempt.stopping = true;
      try { await attempt.bridge.postMessage({ action: 'stop', id: attempt.id }); }
      catch (error) {
        if (current.current !== attempt) return;
        cancel();
        onError(failure(error));
      }
      return;
    }
    if (!bridge?.postMessage) return onError(missingBridge);
    const id = crypto.randomUUID();
    current.current = { id, bridge };
    setActive(true);
    onBusy(true);
    onError('');
    try {
      const text = await bridge.postMessage({ action: 'start', id });
      if (current.current?.id === id && text) callbacks.current.onText(text);
    } catch (error) {
      if (current.current?.id === id) callbacks.current.onError(failure(error));
    } finally {
      if (current.current?.id === id) reset();
    }
  }
  if (lacksDictation()) return null;
  return <>
    <IconButton type="button" label={active ? 'Stop dictation' : bridge ? 'Dictate on this Mac' : 'Dictation unavailable'}
      icon={active ? Square : bridge ? Mic : MicOff} disabled={disabled && !active} aria-pressed={active} onClick={toggle}/>
    {active && <IconButton type="button" label="Cancel dictation" shortcut="Escape" icon={X} onClick={cancel}/>}
  </>;
}
