import { useLayoutEffect, useRef } from 'react';
import { ease, prefersReducedMotion, settle } from '@/lib/motion';

const duration = settle.duration * 1000, eased = progress => 1 - (1 - progress) ** 4;

function rise(element) {
  const message = [...element.querySelectorAll('.history-turn')].at(-1)?.querySelector('.operator');
  if (!message) return;
  const distance = Math.max(0, element.getBoundingClientRect().bottom - message.getBoundingClientRect().bottom);
  message.animate([{ transform: `translateY(${distance}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration, easing: `cubic-bezier(${ease})` });
}

function glide(element, moving) {
  const from = element.scrollTop, started = performance.now();
  let frame;
  const step = now => {
    const progress = Math.min(1, Math.max(0, now - started) / duration), end = element.scrollHeight - element.clientHeight;
    element.scrollTop = from + (end - from) * eased(progress);
    if (progress < 1) frame = requestAnimationFrame(step); else moving.current = false;
  };
  moving.current = true;
  frame = requestAnimationFrame(step);
  return () => { cancelAnimationFrame(frame); moving.current = false; };
}

// A new turn moves the conversation up from the reply box. Following the end waits while it moves.
export function useTurnGlide(ref, turn, still) {
  const moving = useRef(false), last = useRef(turn);
  useLayoutEffect(() => {
    if (last.current === turn) return;
    last.current = turn;
    if (!ref.current || still || prefersReducedMotion()) return;
    rise(ref.current);
    return glide(ref.current, moving);
  }, [turn]);
  return moving;
}
