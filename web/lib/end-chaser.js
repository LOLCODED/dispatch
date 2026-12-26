const catchUpMs = 120, arrived = 0.5;

// Moves a scroll container to its end a little each frame, so a new line pushes the text up instead of making it jump.
export function endChaser(element) {
  let frame = null, top = 0, last = 0;
  const stop = () => { cancelAnimationFrame(frame); frame = null; delete element.dataset.catchingUp; };
  const step = now => {
    const end = element.scrollHeight - element.clientHeight, left = (end - top) * Math.exp(-Math.max(0, now - last) / catchUpMs);
    last = now; top = left < arrived ? end : end - left;
    element.scrollTop = top;
    if (left < arrived) stop(); else frame = requestAnimationFrame(step);
  };
  const start = () => {
    if (frame !== null) return;
    top = element.scrollTop; last = performance.now(); element.dataset.catchingUp = '';
    frame = requestAnimationFrame(step);
  };
  return { start, stop, moving: () => frame !== null };
}
