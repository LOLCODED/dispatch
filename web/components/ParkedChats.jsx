import { BellRing, CalendarClock, TriangleAlert } from 'lucide-react';
import { Link, useWorkspace } from '@/lib/workspace';
import { waitText } from '@/lib/parked-wait.mjs';
import { whenText } from '@/lib/when.mjs';
import './parked-chats.css';

const plural = count => `${count} ${count === 1 ? 'step' : 'steps'}`, asks = new Set(['due', 'missed', 'stuck']);
const titleOf = (plan, state) => { const run = state.runs.find(item => item.id === plan.latestRunId); return state.board?.items?.[plan.chat]?.title ?? run?.summary ?? run?.title ?? 'Parked chat'; };

function wordsFor(plan, state) {
  if (plan.state === 'started') { const run = state.runs.find(item => item.id === plan.latestRunId); return `Started · ${state.labels[run?.status] ?? 'Done'}`; }
  return { due: 'It is time', missed: 'Did not run', stuck: `Could not start: ${plan.problem}` }[plan.state] ?? (plan.mode === 'remind' ? 'Reminds you' : `Does ${plural(plan.steps.filter(step => step.on).length)} without you`);
}

// Everything that waits for one moment: a set time, or background work that ends. The chat itself is where it is changed.
export function ParkedChats() {
  const { state } = useWorkspace(), plans = (state.parked ?? []).filter(plan => plan.state !== 'offered').sort((a, b) => asks.has(b.state) - asks.has(a.state) || (a.at ?? '').localeCompare(b.at ?? ''));
  if (!plans.length) return null;
  return <section className="parked-chats" aria-label="Once"><h2>Once</h2>
    {plans.map(plan => { const Icon = asks.has(plan.state) ? TriangleAlert : plan.mode === 'remind' ? BellRing : CalendarClock;
      return <Link key={plan.id} href={`/chat/${plan.latestRunId}`} data-asks={asks.has(plan.state) || undefined}><Icon aria-hidden="true"/><span><strong>{titleOf(plan, state)}</strong><small>{wordsFor(plan, state)}</small></span>
        <span className="parked-when">{plan.after ? `When ${waitText(plan.after, state.jobs ?? [])}` : whenText(new Date(plan.at))}<small>{plan.place?.staysOn ? plan.place.name : 'This computer'}</small></span></Link>; })}
  </section>;
}
