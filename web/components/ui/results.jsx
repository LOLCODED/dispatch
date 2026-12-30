import { useState } from 'react';
import { ChevronRight, CircleCheck, CircleDashed, CircleHelp, CircleUserRound, CircleX, MessageCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import './results.css';

const shownAtFirst = 6;
const outcomes = {
  passed: { label: 'Passed', icon: CircleCheck, title: 'What was seen is what was expected.' },
  failed: { label: 'Failed', icon: CircleX, title: 'What was seen is not what was expected.' },
  unproven: { label: 'Not proven', icon: CircleDashed, title: 'Nothing was recorded for this case.' },
  reported: { label: 'Reported', icon: MessageCircle, title: 'The agent describes what it saw. dispatch did not compare it itself.' },
};
const scopes = { change: ['Change', 'Tests the change itself'], regression: ['Nearby', 'Tests that something nearby still works'] };
const facts = [['input', 'Steps'], ['expected', 'Expected'], ['observed', 'Observed']];

function Case({ proof }) {
  const { label, icon: Icon, title } = outcomes[proof.result], [scope, meaning] = scopes[proof.scope] ?? [];
  return <li><details data-result={proof.result}>
    <summary><Icon className="result-icon" aria-hidden="true"/><span className="result-name">{proof.scenario}</span>
      {scope && <Badge variant="outline" title={meaning}>{scope}</Badge>}<span className="result-outcome" title={title}>{label}</span><ChevronRight className="result-more" aria-hidden="true"/></summary>
    <dl>{facts.filter(([key]) => proof[key]).map(([key, name]) => <div key={key}><dt>{name}</dt><dd>{proof[key]}</dd></div>)}</dl>
    {proof.result === 'reported' && <p>{title}</p>}
  </details></li>;
}

function Unreadable({ count }) {
  return <li className="result-unreadable"><CircleHelp className="result-icon" aria-hidden="true"/>{count === 1 ? 'A test result could not be read.' : `${count} test results could not be read.`}</li>;
}

const tally = proofs => Object.entries(outcomes).map(([result, { label }]) => [proofs.filter(proof => proof.result === result).length, label.toLowerCase()]).filter(([count]) => count).map(([count, label]) => `${count} ${label}`).join(' · ');

// What an agent says it tested, one row for each case. Its details stay behind a click.
export function TestedList({ proofs }) {
  const [all, showAll] = useState(false), readable = proofs.filter(proof => proof.result !== 'unreadable'), shown = all ? readable : readable.slice(0, shownAtFirst);
  if (!proofs.length) return null;
  return <section className="results" aria-label="What was tested">
    <header><strong>What was tested</strong><span>{tally(readable)}</span></header>
    <ul>{shown.map((proof, index) => <Case key={index} proof={proof}/>)}{readable.length < proofs.length && <Unreadable count={proofs.length - readable.length}/>}</ul>
    {shown.length < readable.length && <Button variant="ghost" size="sm" onClick={() => showAll(true)}>Show all {readable.length}</Button>}
  </section>;
}

// Work an agent can still do. Only this list can be saved for later.
export function StillToCheck({ items, title = 'Not done yet', icon: Icon = CircleDashed, children }) {
  if (!items.length) return null;
  return <section className="results" aria-label={title}>
    <header><strong>{title}</strong></header>
    <ul>{items.map((item, index) => <li key={index} className="result-open"><Icon className="result-icon" aria-hidden="true"/><span>{item}</span></li>)}</ul>
    {children && <footer>{children}</footer>}
  </section>;
}

// What only the owner can do, so it never comes with a button that hands it to an agent.
export const YourTurn = ({ items }) => <StillToCheck title="Your turn" icon={CircleUserRound} items={items}/>;
