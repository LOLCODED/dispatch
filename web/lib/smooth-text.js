import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '@/lib/motion';
import { wholeWords } from '@/lib/writing-text.mjs';

const easeMs = 350, pauseMs = 500;

// Streamed text arrives in bursts; reveal the backlog with an exponential ease so bursts read as a steady stream of whole words.
// What is on screen never gets shorter. A last word without a space after it shows once the stream pauses.
export function useSmoothText(target) {
  const [shown, setShown] = useState(target), reached = useRef(target);
  useEffect(() => {
    if (!target.startsWith(reached.current) || prefersReducedMotion()) {
      reached.current = target; setShown(target); return;
    }
    let frame, pause, last = performance.now();
    const step = now => {
      const backlog = target.length - reached.current.length;
      if (backlog <= 0) { pause = setTimeout(() => setShown(target), pauseMs); return; }
      const count = Math.max(1, Math.round(backlog * Math.min(1, (now - last) / easeMs)));
      last = now; reached.current = target.slice(0, reached.current.length + count);
      const words = wholeWords(reached.current, target);
      setShown(current => target.startsWith(current) && words.length < current.length ? current : words);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); clearTimeout(pause); };
  }, [target]);
  return shown;
}
