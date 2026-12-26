import { ease, prefersReducedMotion, settle } from '@/lib/motion';

// Opens a cover out of the thing that was pressed, so it is clear where Back leads.
export function openFrom(cover, source) {
  if (!cover || !source?.isConnected || prefersReducedMotion()) return;
  const to = cover.getBoundingClientRect(), from = source.getBoundingClientRect();
  if (!from.width || from.bottom < to.top || from.top > to.bottom) return;
  const edge = value => `${Math.max(0, Math.round(value))}px`, inset = [from.top - to.top, to.right - from.right, to.bottom - from.bottom, from.left - to.left].map(edge).join(' ');
  cover.animate([{ clipPath: `inset(${inset} round 12px)`, opacity: 0.4 }, { clipPath: 'inset(0 round 0)', opacity: 1 }], { duration: settle.duration * 1000, easing: `cubic-bezier(${ease})` });
}
