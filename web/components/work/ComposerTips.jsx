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
      <motion.span key={index} initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(4px)' }} transition={{ duration: 0.32, ease }}>
        {command && <b>{command} </b>}{text}
      </motion.span>
    </AnimatePresence>
  </div>;
}
