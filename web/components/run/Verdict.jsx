import { Problem } from '@/components/ui/notice';
import { Check, CheckCheck, Code, Copy, FolderOpen, FolderX, GitCommitHorizontal, Wrench } from 'lucide-react';
import { IconButton, Tooltip } from '@/components/IconButton';
import { api, Link, navigate, useWorkspace } from '@/lib/workspace';
import { useAction } from '@/lib/use-action';
import { useCopied } from '@/lib/use-copied';
import { TrackerOffers } from '@/components/run/TrackerOffer';
import { LinkOffer } from '@/components/run/LinkOffer';
import { usePreferences } from '@/lib/preferences';
import { RiskDecision } from '@/components/run/RiskDecision';
import { useTaskEntry } from '@/components/run/ChatHandoff';
import { currentChecks } from '@/lib/checks.mjs';
import { pausedByOwner } from '@/lib/pause.mjs';

const isAnswer = run => run.kind === 'answer' || run.answered === true;
const inPlace = run => run.project?.git === false;
const verdicts = { ready: run => isAnswer(run) ? 'Answer ready' : run.kind === 'landing' ? `${run.landing.push ? 'Pushed' : 'Landed'}${run.landing.target ? ` ${run.landing.push ? 'to' : 'on'} ${run.landing.target}` : ''}` : inPlace(run) ? 'Ready in the folder' : 'Ready to hand off', blocked: () => 'Needs your decision', failed: () => 'Failed', cancelled: () => 'Cancelled', interrupted: () => 'Interrupted', budget_exceeded: () => 'Budget reached' };
const tones = { ready: 'success', blocked: 'attention', failed: 'danger' };
const handingOff = { pushing: 'Pushing to the base branch', landing: 'Landing on a branch', publishing: 'Opening a draft pull request' };
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function checksLine(run) {
  const checks = currentChecks(run);
  if (!checks.length) return run.status === 'ready' && run.kind !== 'answer' ? 'none required by the verification policy' : 'not run';
  const by = status => checks.filter(check => check.status === status && !check.accepted).length, accepted = checks.filter(check => check.accepted).length;
  return [`${by('passed')} passed`, by('skipped') && `${by('skipped')} skipped by policy`, by('failed') && `${by('failed')} failed`, accepted && `${accepted} accepted as failing on the base too`].filter(Boolean).join(', ') + ` against ${run.revision?.slice(0, 12) ?? 'the candidate'}`;
}
function reviewLine(run) {
  if (!run.project?.review) return 'off';
  const last = run.reviews?.at(-1);
  if (!last) return 'not run';
  return last.status === 'passed' ? 'approved' : last.status === 'findings' ? plural(last.findings?.length ?? 0, 'finding') : last.status;
}
function baseLine(run) {
  if (!run.baseSha) return null;
  if (run.baseSource === 'folder') return `folder snapshot ${run.baseSha.slice(0, 12)}`;
  const source = { origin: 'fetched from origin', local: 'local branch', 'local-unfetched': 'local branch, fetch failed' }[run.baseSource] ?? 'local branch';
  const moved = run.handoff?.baseMoved ? `; origin moved by ${plural(run.handoff.baseMoved, 'commit')} since, rebase before merge` : '';
  return `${run.baseBranch} @ ${run.baseSha.slice(0, 12)} (${source}${moved})`;
}
function warnings(run) {
  const flags = run.flags ?? {}, list = [];
  if (flags.testsChanged?.length) list.push(`Test files changed: ${flags.testsChanged.join(', ')}. Review the test diff before merging.`);
  if (flags.protectedTouched?.length) list.push(`Protected paths touched: ${flags.protectedTouched.join(', ')}.`);
  if (flags.envChanged?.length) list.push(`Environment files changed: ${flags.envChanged.join(', ')}.`);
  if (flags.lockfileChanged?.length) list.push(`Lockfile changed: ${flags.lockfileChanged.join(', ')}.`);
  if (run.handoff?.baseMoved) list.push(`Base moved by ${plural(run.handoff.baseMoved, 'commit')} since this run started. Rebase before merge.`);
  return list;
}

function LinkedFacts({ run }) {
  const changed = (run.linked ?? []).filter(member => member.changedPaths?.length);
  if (!changed.length) return null;
  return <><dt>Linked</dt><dd><ul className="landing-items">{changed.map(member => <li key={member.projectId}>
    {member.name} · {plural(member.changedPaths.length, 'file')} · {member.branch ? <><code className="break-all">{member.branch}</code>{member.headSha && member.headSha !== member.baseSha ? ` @ ${member.headSha.slice(0, 12)}` : ''} · onto {member.baseBranch}</> : <>in place at <code className="break-all">{member.workspace}</code></>}
    {member.delivery?.pr?.url && <> · <a href={member.delivery.pr.url} target="_blank" rel="noopener">#{member.delivery.pr.number ?? '?'}</a></>}
  </li>)}</ul></dd></>;
}

function SqlBlock({ sql }) {
  const [copied, copy] = useCopied();
  return <div className="verdict-sql"><div className="section-heading"><h3>SQL to run before deploy</h3><IconButton label={copied ? 'Copied' : 'Copy SQL'} icon={copied ? Check : Copy} onClick={() => copy(sql)}/></div><pre>{sql}</pre></div>;
}

function WorktreeAction({ run, onUpdate }) {
  const { busy, error, perform } = useAction();
  if (run.kind === 'answer' || !run.baseSha || inPlace(run) || run.handingOff) return null;
  if (run.worktreeRemovedAt) return <p className="muted">Worktree removed{run.branchKept ? `; branch ${run.branch} kept because it holds unpushed commits` : ''}.</p>;
  return <div className="verdict-actions"><IconButton label="Remove worktree" icon={FolderX} variant="outline" disabled={busy} onClick={() => perform(async () => onUpdate(await api(`/api/runs/${run.id}/worktree/remove`, {})))}/><Problem>{error}</Problem></div>;
}


function BranchActions({ run }) {
  const { state } = useWorkspace();
  const { busy, error, perform } = useAction(), [copied, copy] = useCopied(), { editor } = usePreferences();
  const folder = inPlace(run) && run.kind !== 'answer' && Boolean(run.baseSha);
  if (!folder && (run.kind === 'answer' || !run.branch || !run.baseSha || (run.worktreeRemovedAt && !run.branchKept))) return null;
  const open = target => perform(() => api(`/api/runs/${run.id}/open`, { target, editor: target === 'editor' ? editor || null : undefined }));
  const worktree = !state.hosted && !run.worktreeRemovedAt, deliveryError = run.delivery?.error?.message, name = folder ? run.workspace : run.branch, what = folder ? 'folder path' : 'branch name';
  return <div className="verdict-actions verdict-branch-actions" role="group" aria-label={folder ? 'Folder' : 'Branch'}>
    <Tooltip label={copied ? 'Copied' : `Copy ${what}`}><button type="button" className="verdict-branch break-all" aria-label={`Copy ${what}: ${name}`} onClick={() => copy(name)}><code>{name}</code></button></Tooltip>
    {worktree && <IconButton label="Open in editor" icon={Code} disabled={busy} onClick={() => open('editor')}/>}
    {worktree && <IconButton label="Open folder" icon={FolderOpen} disabled={busy} onClick={() => open('folder')}/>}
    {(error || deliveryError) && <p className="error" role="alert">{error || deliveryError}</p>}
  </div>;
}

const failedCi = ci => (ci?.checks ?? []).filter(check => check.status === 'completed' && !['success', 'neutral', 'skipped'].includes(check.conclusion));

function CiRepair({ run, onUpdate }) {
  const { busy, error, perform } = useAction(), ci = run.delivery?.ci, failed = failedCi(ci);
  if (ci?.state !== 'failure' || ci.sha !== run.delivery.headSha || run.supersededBy || !run.sessionId) return null;
  const repair = () => perform(async () => { const next = await api(`/api/runs/${run.id}/delivery/repair`, {}); onUpdate(next); navigate(`/runs/${next.id}`); });
  return <div className="verdict-ci" role="group" aria-label="CI failed">
    <p>CI failed on {ci.sha.slice(0, 12)}: {failed.map(check => check.name || 'unnamed check').join(', ')}</p>
    <IconButton label="Repair CI failures" icon={Wrench} variant="outline" disabled={busy} onClick={repair}/>
    <Problem>{error}</Problem>
  </div>;
}

// A check that also fails on the untouched base commit can be accepted for this revision; any later change runs it again.
function AcceptPreexisting({ run, onUpdate }) {
  const { busy, error, perform } = useAction();
  const failing = currentChecks(run).filter(check => check.status === 'failed' && check.base === 'failed' && !check.accepted);
  if (!['blocked', 'failed'].includes(run.status) || !failing.length || run.supersededBy || !run.sessionId) return null;
  const accept = () => perform(async () => { const next = await api(`/api/runs/${run.id}/accept-preexisting`, {}); onUpdate(next); navigate(`/runs/${next.id}`); });
  return <div className="verdict-ci" role="group" aria-label="Failing before this task">
    <p>{failing.map(check => check.name).join(', ')} also {failing.length === 1 ? 'fails' : 'fail'} on the untouched base commit, so this task did not cause {failing.length === 1 ? 'it' : 'them'}.</p>
    <IconButton label="Accept pre-existing failure" icon={CheckCheck} variant="outline" disabled={busy} onClick={accept}/>
    <Problem>{error}</Problem>
  </div>;
}

function FinishAsIs({ run, onUpdate }) {
  const { busy, error, perform } = useAction(), tree = run.blockedTree, files = (tree?.files ?? 0) + (tree?.linkedFiles ?? 0);
  if (run.status !== 'blocked' || !files || run.supersededBy || !run.sessionId) return null;
  const finish = () => perform(async () => { const next = await api(`/api/runs/${run.id}/finish-as-is`, {}); onUpdate(next); navigate(`/runs/${next.id}`); });
  const replies = tree.repeats - 1;
  return <div className="verdict-ci" role="group" aria-label="Take the changes as they are">
    <p>{replies > 0 && `Your last ${replies === 1 ? 'reply' : `${replies} replies`} changed no files. `}Take the {plural(files, 'changed file')} as they are: dispatch runs the checks and saves a commit without another agent turn, and lists the open question as work left. You can also open the worktree and finish by hand.</p>
    <IconButton label="Check and save as is" icon={GitCommitHorizontal} variant="outline" disabled={busy} onClick={finish}/>
    <Problem>{error}</Problem>
  </div>;
}

export function Verdict({ run, onUpdate }) {
  const paused = pausedByOwner(run, useTaskEntry(run.id)), verdict = paused ? 'Paused' : handingOff[run.handingOff] ?? verdicts[run.status]?.(run);
  if (!verdict) return null;
  const list = warnings(run), base = baseLine(run), changed = run.changedPaths?.length ?? run.blockedTree?.files ?? 0, tone = run.handingOff ? 'active' : tones[run.status] ?? 'muted';
  return <section className={`verdict tone-${tone}`} aria-label="Verdict">
    <h2>{verdict}</h2>
    {!isAnswer(run) && <dl className="verdict-facts">
      <dt>Checks</dt><dd>{checksLine(run)}</dd>
      <dt>Review</dt><dd>{reviewLine(run)}</dd>
      {base && <><dt>Base</dt><dd className="break-all">{base}</dd></>}
      <dt>Files</dt><dd>{changed ? plural(changed, 'file') + ' changed' : 'no changes'}</dd>
      {run.landed && <><dt>{run.landed.pushed ? 'Pushed' : 'Landed'}</dt><dd>{run.landed.target ? <>{run.landed.pushed ? 'to' : 'on'} {run.landed.target} at <Link href={`/runs/${run.landed.runId}`}>{run.landed.commit.slice(0, 12)}</Link></> : <Link href={`/runs/${run.landed.runId}`}>{(run.landed.linked ?? []).map(lane => `${lane.name} on ${lane.target}`).join(', ') || 'see landing'}</Link>}</dd></>}
      {run.landing && <><dt>Tasks</dt><dd><ul className="landing-items">{run.landing.items.map(item => <li key={item.runId}><Link href={`/runs/${item.runId}`}>{item.title}</Link> · {item.landedAs ?? run.landing.strategy}{item.resolutionRunId ? ', conflict resolved by its agent' : ''}{item.repairRunId ? ', check repaired by its agent' : ''}</li>)}</ul></dd></>}
      {run.delivery?.pr?.url && <><dt>Pull request</dt><dd><a href={run.delivery.pr.url} target="_blank" rel="noopener">#{run.delivery.pr.number ?? '?'}</a></dd></>}
      <LinkedFacts run={run}/>
    </dl>}
    {list.length > 0 && <ul className="verdict-warnings" aria-label="Warnings">{list.map(item => <li key={item}>{item}</li>)}</ul>}
    <RiskDecision decision={run.riskAssessments?.at(-1)} selection={run.riskSelection}/>
    {run.sqlToRun && <SqlBlock sql={run.sqlToRun}/>}
    <AcceptPreexisting run={run} onUpdate={onUpdate}/>
    <FinishAsIs run={run} onUpdate={onUpdate}/>
    <CiRepair run={run} onUpdate={onUpdate}/>
    <TrackerOffers run={run} onUpdate={onUpdate}/>
    <LinkOffer run={run} onUpdate={onUpdate}/>
    <BranchActions run={run}/>
    <WorktreeAction run={run} onUpdate={onUpdate}/>
  </section>;
}
