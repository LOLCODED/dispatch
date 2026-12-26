import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Minus, X } from 'lucide-react';
import { artifactUrl, isImage } from '@/components/run/Artifacts';
import { StepIcon } from '@/components/run/TimelineTile';
import { Button } from '@/components/ui/button';
import { CommandLine, CommandOutput } from '@/components/ui/command-shell';
import { Problem } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { useRunSteps } from '@/lib/steps';
import { useTyped } from '@/lib/use-typed';
import { browserCaption, ownSteps, stepArtifacts, stepTitle } from '@/lib/timeline.mjs';
import { duration, openFailures, workSteps, workSummary } from '@/lib/work-steps.mjs';
import './work-log.css';

const recentRows = 6, historyRows = 40, foldAfterMs = 900;

function rowText(step) {
  if (step.kind !== 'browser.step') return stepTitle(step);
  const { verb, object } = browserCaption(step);
  return `${verb} ${object}`.trim();
}
export const StepList = ({ steps, live = false }) => <ol>{steps.map((step, index) => <li key={step.id} data-running={live && index === steps.length - 1 || undefined} data-failed={Boolean(step.error || step.failed) || undefined}><StepIcon kind={step.kind}/><span>{rowText(step)}</span></li>)}</ol>;

function Shot({ run, step, onOpenArtifact }) {
  const artifact = step && stepArtifacts(step, run).find(isImage);
  if (!artifact) return null;
  return <Button variant="ghost" className="work-shot" aria-label={`Open ${artifact.name}`} onClick={() => onOpenArtifact({ runId: run.id, artifact, items: [artifact], step })}><img src={`${artifactUrl(run.id, artifact)}?inline`} alt=""/></Button>;
}

// A command only reports back when it ends, so a clock shows that it is still going.
function Clock({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return <time>{duration(Math.floor(Math.max(0, now - Date.parse(since)) / 1000) * 1000)}</time>;
}

export const Fold = ({ open, children, ...props }) => <div className="work-fold" data-open={open || undefined} inert={!open} {...props}><div>{children}</div></div>;
const marks = { failed: [X, 'Failed'], unfinished: [Minus, 'Not finished'], ok: [Check, 'Done'] };
function Mark({ row }) {
  if (row.running) return <i className="work-live" role="img" aria-label="Running"/>;
  const [Icon, label] = marks[row.failed ? 'failed' : row.unfinished ? 'unfinished' : 'ok'];
  return <Icon className="drawn" role="img" aria-label={label}/>;
}

function Typing({ command }) {
  const { typed } = useTyped(command);
  return <div className="command-well work-command"><CommandLine command={command} typed={typed}/></div>;
}

const Took = ({ row }) => row.running ? <Clock since={row.at}/> : row.tookMs !== null && <time>{duration(row.tookMs)}</time>;

function PlainStep({ row, kept }) {
  return <Fold open={kept}><div className="work-step" data-failed={row.failed || undefined}>
    <Mark row={row}/><div><strong>{row.title}</strong>{row.command && <Fold open={row.running}><Typing command={row.command}/></Fold>}{!row.running && row.command && row.last && <small>{row.last}</small>}</div><Took row={row}/>
  </div></Fold>;
}

function Shell({ rows, name }) {
  const [all, showAll] = useState(false), shown = all ? rows : rows.slice(-historyRows), hidden = rows.length - shown.length;
  return <div className="command-well work-shell">
    {hidden > 0 && <Button variant="ghost" size="xs" onClick={() => showAll(true)}>Show {hidden} earlier</Button>}
    {shown.map(row => <div key={row.id} data-failed={row.failed || undefined}>
      <div>{row.command ? <CommandLine command={row.command} prompt={name}/> : <span>{row.title}</span>}<Took row={row}/></div>
      {row.command && row.output && <CommandOutput data-failed={row.failed || undefined}>{row.output}</CommandOutput>}
    </div>)}
  </div>;
}

// Stays open for a moment after the work ends, so the last step is seen to finish.
export function useFolded(live) {
  const [folded, fold] = useState(!live), [watched, watch] = useState(live);
  useEffect(() => { if (live) { fold(false); watch(true); return; } const timer = setTimeout(() => fold(true), foldAfterMs); return () => clearTimeout(timer); }, [live]);
  return { folded, watched };
}

function useWork(run, live, wanted) {
  const { steps, error } = useRunSteps(run.id, wanted ? run.stepCount ?? 0 : 0), own = useMemo(() => ownSteps(steps, run, 0), [steps, run.id]), rows = useMemo(() => workSteps(own, live), [own, live]);
  return { rows, error, loading: wanted && !steps.length && !error, shot: live && own.findLast(step => step.kind === 'browser.step' && step.screenshotAfter) };
}

function countOf(run) {
  const { tools = 0, browser = 0 } = run.stepSummary ?? {}, helpers = run.subagents ?? [], offered = (run.interactions ?? []).filter(item => item.command).length;
  return Math.max(0, tools - offered - helpers.reduce((sum, helper) => sum + 1 + helper.toolCount, 0)) + browser;
}

// Plain steps while it works, one line once it is done, and the whole shell behind that line. Something that never worked stays in sight.
export function WorkLog({ run, live, current = false, onOpenArtifact }) {
  const [open, setOpen] = useState(false), { folded, watched } = useFolded(live), count = countOf(run), { rows, error, loading, shot } = useWork(run, live, count > 0 && (open || live || current));
  if (!count) return null;
  const { failed, text } = workSummary(rows), troubles = new Set(openFailures(rows).slice(-3).map(row => row.id)), recent = watched ? rows.slice(-recentRows) : [], steps = rows.filter(row => recent.includes(row) || !live && troubles.has(row.id));
  const spentMs = rows.reduce((sum, row) => sum + (row.tookMs ?? 0), 0), Icon = failed ? X : Check;
  return <section className="work-log" aria-label="Work log">
    <Button variant="ghost" className="work-line" aria-expanded={open} title={open ? 'Hide the commands' : 'Show every command and what it said'} onClick={() => setOpen(!open)}>
      {live ? <span className="command-spin" aria-hidden="true"/> : <Icon className="drawn" aria-hidden="true" data-failed={failed > 0 || undefined}/>}
      <span>{live ? 'Working' : rows.length ? text : `${count} ${count === 1 ? 'step' : 'steps'}`}</span>{!live && spentMs > 0 && <time>{duration(spentMs)}</time>}<ChevronRight aria-hidden="true"/></Button>
    {!open && <div className="work-steps">{steps.map(row => <PlainStep key={row.id} row={row} kept={!folded || troubles.has(row.id)}/>)}</div>}
    {!open && shot && <Shot run={run} step={shot} onOpenArtifact={onOpenArtifact}/>}
    {open && (loading ? <SkeletonRows label="Opening the commands" rows={3}/> : <Shell rows={rows} name={run.project?.name}/>)}
    <Problem>{error}</Problem>
  </section>;
}
