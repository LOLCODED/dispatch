import { useEffect, useEffectEvent, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { openFrom } from '@/lib/open-from';

// Covers the conversation, which stays as it was underneath: same place, same draft.
export function OpenedCover({ title, status, actions, waiting, onBack, children }) {
  const back = useRef(null), cover = useRef(null);
  const leave = useEffectEvent(event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onBack(); } });
  useEffect(() => {
    const from = document.activeElement; openFrom(cover.current, from); back.current?.focus();
    window.addEventListener('keydown', leave);
    return () => { window.removeEventListener('keydown', leave); requestAnimationFrame(() => from?.isConnected && from.focus()); };
  }, []);
  return <section ref={cover} className="opened-file" aria-label={title}>
    <div className="opened-bar">
      <Button ref={back} type="button" size="sm" variant="ghost" onClick={onBack}><ArrowLeft aria-hidden="true"/>Back to chat{waiting && <i className="opened-waiting" role="img" aria-label="The chat is waiting for your answer" title="The chat is waiting for your answer"/>}</Button>
      <strong>{title}</strong>{status}
      {actions}
    </div>
    {children}
  </section>;
}
