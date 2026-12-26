import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '@/lib/motion';

const perSecond = 45, longestMs = 1400;

// Types a command out once. With `live` off, or with reduced motion, it is simply there.
export function useTyped(text, live = true) {
  const [count, setCount] = useState(() => live && !prefersReducedMotion() ? 0 : text.length);
  useEffect(() => {
    if (count >= text.length) return;
    const speed = Math.max(perSecond, text.length / longestMs * 1000), started = performance.now();
    const timer = setInterval(() => setCount(current => Math.max(current, Math.min(text.length, Math.floor((performance.now() - started) / 1000 * speed)))), 40);
    return () => clearInterval(timer);
  }, [text, count >= text.length]);
  return { typed: text.slice(0, count), done: count >= text.length };
}
