import { useState } from 'react';
import { BellRing, CalendarClock, ChevronDown, Clock3, Laptop, Server, TriangleAlert, X } from 'lucide-react';
import { Pager, usePage } from '@/components/ListControls';
import { ProviderText } from '@/components/ProviderIcon';
import { Fold } from '@/components/run/WorkLog';
import { JobRow } from '@/components/run/Jobs';
import { Button } from '@/components/ui/button';
import { flowAmount, planAsks, shownSteps } from '@/lib/flows.mjs';
import { needsOwner } from '@/lib/jobs.mjs';
import { waitText } from '@/lib/parked-wait.mjs';
import { agentName } from '@/lib/providers.mjs';
import { whenText } from '@/lib/when.mjs';
import { Link, useWorkspace } from '@/lib/workspace';
import './flows.css';

const firstSteps = 6, pageSize = 10;

export function Where({ flow, chat = true }) {
  const Icon = flow.staysOn ? Server : Laptop;
  return <small className="flow-where">{chat && flow.chatTitle && (flow.href ? <Link href={flow.href}>{flow.chatTitle}</Link> : <span>{flow.chatTitle}</span>)}<span><Icon aria-hidden="true"/>{flow.device}</span></small>;
}

const chosen = plan => plan.steps.filter(step => step.on !== false);
function planTitle(plan) {
  const [first, ...more] = chosen(plan);
  return first ? `${first.name}${more.length ? ` and ${more.length} more` : ''}` : 'Reminder';
}
function planWords(plan, state) {
  if (plan.state === 'started') return `Started · ${state.labels[plan.run?.status] ?? 'Done'}`;
  return { due: 'It is time', missed: 'Did not run', stuck: `Could not start: ${plan.problem}` }[plan.state];
}
const planMoment = (plan, jobs) => plan.after ? `When ${waitText(plan.after, jobs)}` : whenText(new Date(plan.at));

function PlanStep({ plan }) {
  const { state } = useWorkspace(), asks = planAsks(plan), Icon = asks ? TriangleAlert : plan.mode === 'remind' ? BellRing : Clock3, words = planWords(plan, state);
  return <li className="job" data-asks={asks || undefined}><div><span className="job-mark"><Icon aria-hidden="true"/></span><span className="job-name"><strong title={chosen(plan).map(step => step.name).join('\n')}>{planTitle(plan)}</strong>
    <small>{words ?? <><ProviderText provider={plan.run?.provider} name={agentName(plan.run)}/> {plan.mode === 'remind' ? 'reminds you' : 'does this in the chat'} {planMoment(plan, state.jobs ?? []).replace(/^\p{Lu}/u, letter => letter.toLowerCase())}</>}</small></span>
    {plan.href && <Button asChild size="sm" variant={asks ? 'outline' : 'ghost'}><Link href={plan.href}>Open the chat</Link></Button>}</div></li>;
}

function PlanRow({ flow }) {
  const { state } = useWorkspace(), [plan] = flow.plans, asks = planAsks(plan), Icon = asks ? TriangleAlert : plan.mode === 'remind' ? BellRing : CalendarClock;
  return <li><Link className="flow-plan" href={plan.href} data-asks={asks || undefined}><Icon aria-hidden="true"/><span><strong>{planTitle(plan)}</strong><small>{planWords(plan, state) ?? (plan.mode === 'remind' ? 'Reminder' : 'Runs without you')} · {flow.title}</small></span>
    <span className="flow-when">{planMoment(plan, state.jobs ?? [])}<Where flow={flow} chat={false}/></span></Link></li>;
}

const firstOf = (job, jobs) => job.state === 'waiting' && jobs.find(item => item.id === job.after);
function Steps({ flow }) {
  const [all, showAll] = useState(false), shown = shownSteps(flow.jobs, { all, first: firstSteps }), hidden = flow.jobs.length - shown.length;
  return <><ol className="jobs flow-steps">{shown.map(job => { const first = firstOf(job, flow.jobs); return <JobRow key={job.id} job={job}>{first && <small>When “{first.name}” is done</small>}</JobRow>; })}
    {flow.plans.map(plan => <PlanStep key={plan.id} plan={plan}/>)}</ol>
    {flow.jobs.length > firstSteps && <Button type="button" variant="ghost" size="sm" className="jobs-more" onClick={() => showAll(!all)}>{all ? 'Show fewer' : `Show ${hidden} more`}</Button>}</>;
}

function ManySteps({ flow, startOpen }) {
  const [open, setOpen] = useState(startOpen), { text, share } = flowAmount(flow), bad = flow.jobs.some(needsOwner) || flow.plans.some(planAsks);
  return <li className="flow" data-bad={bad || undefined}><div className="flow-head"><span className="job-mark">{bad ? <X aria-hidden="true"/> : flow.section === 'now' ? <i className="work-live" aria-hidden="true"/> : <Clock3 aria-hidden="true"/>}</span>
      <span className="flow-name"><strong>{flow.title}</strong><Where flow={flow} chat={flow.chatTitle !== flow.title}/></span>
      <span className="flow-amount"><small>{text}</small><span className="job-bar" aria-hidden="true"><i style={{ width: `${share * 100}%` }}/></span></span>
      <Button type="button" variant="ghost" size="icon-sm" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the steps of ${flow.title}`} title={open ? 'Hide the steps' : 'Show the steps'} onClick={() => setOpen(!open)}><ChevronDown aria-hidden="true"/></Button></div>
    <Fold open={open}><Steps flow={flow}/></Fold></li>;
}

function Flow({ flow, startOpen }) {
  if (flow.jobs.length + flow.plans.length > 1) return <ManySteps flow={flow} startOpen={startOpen}/>;
  return flow.plans.length ? <PlanRow flow={flow}/> : <JobRow job={flow.jobs[0]}><Where flow={flow}/></JobRow>;
}

export function Section({ id, label, count, tools, children }) {
  return <section className="flow-section" aria-label={label} data-section={id}><header><h2>{label}</h2><small>{count}</small>{tools}</header>{children}</section>;
}

export function FlowRows({ flows, resetKey }) {
  const paged = usePage(flows, pageSize, resetKey);
  return <><ul className="flows">{paged.items.map((flow, index) => <Flow key={flow.id} flow={flow} startOpen={index === 0 || flow.section === 'needs'}/>)}</ul><Pager paged={paged}/></>;
}
