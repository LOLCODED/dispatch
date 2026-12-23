import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronsRight } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { ease, rise } from '@/lib/motion';
import './setup.css';

const follow = delay => ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.3, ease } });
const typing = 'button, a, input, textarea, select, [role=switch], [role=dialog], [role=combobox]';

function StepNav({ first, last, ready, busy, hint, onBack, onNext, onSkip }) {
  return <>
    {!first && <IconButton label="Back" icon={ArrowLeft} disabled={busy} onClick={onBack}/>}
    {!last && onSkip && <IconButton label="Skip setup" icon={ChevronsRight} disabled={busy} onClick={onSkip}/>}
    <span className="welcome-grow"/>
    {!ready && hint && <span className="muted">{hint}</span>}
    {last ? <Button disabled={busy} onClick={onNext}>dispatch<ArrowUpRight aria-hidden="true"/></Button>
      : onNext && <IconButton label="Continue" icon={ArrowRight} variant="default" disabled={!ready || busy} onClick={onNext}/>}
  </>;
}

// One question at a time. `step` gives the title as words with one accent, so every step reads and moves the same.
export function SetupFrame({ step, index, count, ready = true, busy, hint, error, aside, onBack, onNext, onSkip, children }) {
  const heading = useRef(null), last = index === count - 1, words = step.words.split(' ');
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [step.words]);
  useEffect(() => {
    const enter = event => {
      if (event.key !== 'Enter' || last || !ready || busy || !onNext || event.target.closest?.(typing)) return;
      event.preventDefault(); onNext();
    };
    window.addEventListener('keydown', enter); return () => window.removeEventListener('keydown', enter);
  });
  return <main className="welcome" data-aside={aside ? true : undefined}>
    <div className="welcome-progress" aria-hidden="true"><motion.span animate={{ width: `${((index + 1) / count) * 100}%` }} transition={{ duration: 0.6, ease }}/></div>
    <div className="welcome-columns">
      <div className="welcome-inner" key={step.words}>
        <motion.p className="eyebrow" {...follow(0)}>Step {index + 1} of {count} · {step.title}</motion.p>
        <h1 ref={heading} tabIndex={-1} className="welcome-title">{words.map((word, place) => <span key={place}><motion.span className="intro-word" {...rise(place, 0)}>{word}</motion.span>{' '}</span>)}<motion.em {...rise(words.length, 0)}>{step.accent}</motion.em></h1>
        <motion.p className="welcome-lede" {...follow(0.12)}>{step.lede}</motion.p>
        <motion.div className="welcome-body" {...follow(0.16)}>{children}</motion.div>
        <Problem>{error}</Problem>
        <motion.footer className="welcome-nav" {...follow(0.2)}><StepNav first={index === 0 && !onBack} last={last} ready={ready} busy={busy} hint={hint} onBack={onBack} onNext={onNext} onSkip={onSkip}/></motion.footer>
      </div>
      {aside}
    </div>
  </main>;
}
