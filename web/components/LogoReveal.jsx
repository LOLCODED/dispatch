import { useEffect, useRef, useState } from 'react';
import { stagger, useAnimate, useReducedMotionConfig } from 'motion/react';
import { Logo } from '@/components/Logo';
import { ease } from '@/lib/motion';
import { isLaunch } from '@/lib/shell.mjs';
import { navigate, useWorkspace } from '@/lib/workspace';

const letters = [...'dispatch'];
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function drawMark(animate) {
  const word = animate('.reveal-word span', { opacity: [0, 1], y: [10, 0] }, { duration: 0.42, delay: stagger(0.045, { startDelay: 0.52 }), ease });
  await animate('.reveal-logo', { opacity: [0, 1], scale: [0.4, 1], rotate: [-12, 0] }, { duration: 0.56, ease: [0.34, 1.56, 0.64, 1] });
  await animate('.reveal-logo path', { strokeDashoffset: [1, 0] }, { duration: 0.56, ease: [0.65, 0, 0.35, 1] });
  await word;
}

async function dockMark(scope, animate) {
  const target = document.querySelector('.masthead .brand-mark svg, .rail .brand svg')?.getBoundingClientRect();
  const mark = scope.querySelector('.reveal-mark'), logo = scope.querySelector('.reveal-logo');
  const fade = animate('.reveal-bg', { opacity: 0 }, { duration: 0.62, delay: 0.12, ease: 'easeOut' });
  if (!target) return animate(scope, { opacity: 0 }, { duration: 0.3 });
  const from = logo.getBoundingClientRect(), box = mark.getBoundingClientRect();
  mark.style.transformOrigin = `${from.left - box.left}px ${from.top - box.top}px`;
  await animate(mark, { x: target.left - from.left, y: target.top - from.top, scale: target.width / from.width }, { duration: 0.82, ease: [0.65, 0, 0.25, 1] });
  await fade;
}

// Draws the logo over the page, waits for `onDrawn`, then docks it into the header. Any key or click ends it at once.
export function LogoReveal({ onDrawn, onDone }) {
  const [scope, animate] = useAnimate(), reduced = useReducedMotionConfig();
  useEffect(() => {
    const root = document.documentElement;
    let over = false;
    const end = () => { if (over) return; over = true; delete root.dataset.revealing; onDone(); };
    const play = async () => {
      await drawMark(animate);
      if (!over) await onDrawn();
      await nextFrame();
      if (!over) await dockMark(scope.current, animate);
    };
    const skip = () => Promise.resolve(onDrawn()).finally(end);
    if (reduced) { skip(); return; }
    root.dataset.revealing = '';
    play().finally(end);
    for (const event of ['keydown', 'pointerdown']) window.addEventListener(event, skip, { once: true, capture: true });
    return () => { over = true; delete root.dataset.revealing; for (const event of ['keydown', 'pointerdown']) window.removeEventListener(event, skip, { capture: true }); };
  }, []);
  if (reduced) return null;
  return <div ref={scope} className="reveal" aria-hidden="true">
    <div className="reveal-bg"/>
    <div className="reveal-mark">
      <span className="reveal-logo"><Logo/></span>
      <span className="reveal-word">{letters.map((letter, index) => <span key={index}>{letter}</span>)}<span className="brand-period">.</span></span>
    </div>
  </div>;
}

export const SetupReveal = ({ onDone }) => <LogoReveal onDone={onDone} onDrawn={() => pause(420).then(() => navigate('/'))}/>;

const openedKey = 'dispatch-opened', longestWaitMs = 4000;
function firstOpening() {
  if (!['/', '/welcome'].includes(location.pathname) || !isLaunch()) return false;
  try { const seen = sessionStorage.getItem(openedKey); sessionStorage.setItem(openedKey, 'yes'); return !seen; } catch { return false; }
}

// Plays once when the app opens, over the moment it connects. A service that does not answer is not kept behind it.
export function OpeningReveal() {
  const { loaded } = useWorkspace(), [playing, setPlaying] = useState(firstOpening), ready = useRef(null);
  ready.current ??= Promise.withResolvers();
  useEffect(() => { if (loaded) ready.current.resolve(); }, [loaded]);
  return playing && <LogoReveal onDone={() => setPlaying(false)} onDrawn={() => Promise.race([ready.current.promise, pause(longestWaitMs)])}/>;
}
