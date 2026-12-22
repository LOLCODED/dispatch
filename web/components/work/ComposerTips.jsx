import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ease } from '@/lib/motion';

const tipMs = 6000;
const tips = [
  ['', 'What should I handle?'],
  ['/widget', 'my token use this week'],
  ['', 'What needs my attention?'],
  ['', 'Move the terminal widget to the top'],
  ['/workflow', 'review my pull requests every morning'],
  ['', 'What’s blocking my pull requests?'],
  ['/todo', 'update the changelog'],
];

export function ComposerTips() {
  const [index, setIndex] = useState(0), [command, text] = tips[index];
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) setIndex(current => (current + 1) % tips.length); }, tipMs);
    return () => clearInterval(timer);
  }, []);
  return <div className="composer-tips" aria-hidden="true">
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={index} exit={{ opacity: 0, y: -8, filter: 'blur(4px)' }} transition={{ duration: 0.28, ease }}>
        {index > 0 && <small>Try</small>}
        <span className="composer-tip">{command && <b>{command} </b>}{text}</span>
      </motion.span>
    </AnimatePresence>
  </div>;
}
