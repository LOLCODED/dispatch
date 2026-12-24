import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { artifactUrl, isImage } from '@/components/run/Artifacts';
import { StepIcon } from '@/components/run/TimelineTile';
import { Button } from '@/components/ui/button';
import { useRunSteps } from '@/lib/steps';
import { browserCaption, ownSteps, stepArtifacts, stepTitle, workRows } from '@/lib/timeline.mjs';
import './work-log.css';

const recentRows = 6;
const counted = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function rowText(step) {
  if (step.kind !== 'browser.step') return stepTitle(step);
  const { verb, object } = browserCaption(step);
  return `${verb} ${object}`.trim();
}

function Shot({ run, step, onOpenArtifact }) {
  const artifact = step && stepArtifacts(step, run).find(isImage);
  if (!artifact) return null;
  return <Button variant="ghost" className="work-shot" aria-label={`Open ${artifact.name}`} onClick={() => onOpenArtifact({ runId: run.id, artifact, items: [artifact], step })}><img src={`${artifactUrl(run.id, artifact)}?inline`} alt=""/></Button>;
}

export const StepList = ({ steps, live = false }) => <ol>{steps.map((step, index) => <li key={step.id} data-running={live && index === steps.length - 1 || undefined} data-failed={Boolean(step.error || step.failed) || undefined}><StepIcon kind={step.kind}/><span>{rowText(step)}</span></li>)}</ol>;

function Rows({ run, live, onOpenArtifact }) {
  const { steps, error } = useRunSteps(run.id, run.stepCount ?? 0), [all, showAll] = useState(false);
  const rows = useMemo(() => workRows(ownSteps(steps, run, 0)), [steps, run]), shown = all ? rows : rows.slice(-recentRows), hidden = rows.length - shown.length;
  return <>
    {hidden > 0 && <Button variant="ghost" size="xs" onClick={() => showAll(true)}>Show {hidden} earlier</Button>}
    <StepList steps={shown} live={live}/>
    <Shot run={run} step={rows.findLast(step => step.screenshotAfter)} onOpenArtifact={onOpenArtifact}/>
    {error && <p className="muted">{error}</p>}
  </>;
}

export function WorkLog({ run, live, onOpenArtifact }) {
  const [choice, choose] = useState(null), open = choice ?? live, { tools: every = 0, browser = 0 } = run.stepSummary ?? {}, helpers = run.subagents ?? [];
  const tools = Math.max(0, every - helpers.reduce((sum, helper) => sum + 1 + helper.toolCount, 0));
  if (!tools && !browser) return null;
  const summary = [live ? 'Working' : 'Worked', tools > 0 && counted(tools, 'tool call'), browser > 0 && counted(browser, 'browser step')].filter(Boolean).join(' · ');
  return <section className="work-log" aria-label="Work log">
    <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => choose(!open)}><ChevronRight aria-hidden="true"/>{summary}</Button>
    {open && <Rows run={run} live={live} onOpenArtifact={onOpenArtifact}/>}
  </section>;
}
