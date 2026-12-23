import { useEffect, useRef, useState } from 'react';
import { ArrowUpToLine, GitMerge, GitPullRequest, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Notice, Problem } from '@/components/ui/notice';
import { SplitButton } from '@/components/ui/split-button';
import { LandDialog } from '@/components/LandDialog';
import { PullRequestDialog } from '@/components/PullRequestDialog';
import { pushLabel } from '@/lib/push-label.mjs';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate } from '@/lib/workspace';

const openPullRequest = 'Open draft pull request';

function PushChoice({ run, onPullRequest }) {
  const { busy, error, perform } = useAction();
  const push = () => perform(async () => { await api('/api/landings', { runIds: [run.id], push: true }); });
  const choices = [
    { key: 'push', label: pushLabel(run), icon: ArrowUpToLine, act: push },
    ...(run.publishable ? [{ key: 'pull-request', label: openPullRequest, icon: GitPullRequest, act: onPullRequest }] : []),
  ];
  const first = choices.find(choice => choice.key === run.whenReady) ?? choices[0], others = choices.filter(choice => choice !== first);
  return <>
    <SplitButton label={first.label} icon={first.icon} menuLabel="Other ways to deliver" disabled={busy} onClick={first.act}>
      {others.map(({ key, label, icon: Icon, act }) => <DropdownMenuItem key={key} onSelect={act}><Icon aria-hidden="true"/>{label}</DropdownMenuItem>)}
      {others.length > 0 && <DropdownMenuSeparator/>}
      <DropdownMenuItem onSelect={() => navigate(`/admin/projects/${run.projectId}#extras`)}><Settings2 aria-hidden="true"/>Change the default</DropdownMenuItem>
    </SplitButton>
    <Problem>{error}</Problem>
  </>;
}

export function PushProblem({ run }) {
  if (!run.pushProblem) return null;
  return <Notice kind="problem" title="The push did not go through">{run.pushProblem.message} <Link href={`/runs/${run.pushProblem.runId}`}>Details</Link></Notice>;
}

// The run streams its own state; the chat list only polls, so it is told when a handoff starts or ends.
function useListRefresh(handingOff) {
  const previous = useRef(handingOff);
  useEffect(() => { if (previous.current !== handingOff) window.dispatchEvent(new Event('dispatch-refresh')); previous.current = handingOff; }, [handingOff]);
}

export function HandoffActions({ run }) {
  useListRefresh(run.handingOff);
  const [dialog, setDialog] = useState(null), close = () => setDialog(null), pullRequest = run.delivery?.pr?.url;
  if (run.handingOff === 'pushing') return <Button disabled><ArrowUpToLine aria-hidden="true"/>{pushLabel(run, 'Pushing')}…</Button>;
  if (run.supersededBy || run.handingOff || (!run.landable && !run.publishable && !run.pushable && !pullRequest)) return null;
  return <div className="run-review-actions" role="group" aria-label="Next step">
    {run.pushable ? <PushChoice run={run} onPullRequest={() => setDialog('pull-request')}/>
      : pullRequest ? <Button asChild><a href={pullRequest} target="_blank" rel="noopener"><GitPullRequest aria-hidden="true"/>View pull request</a></Button>
        : run.publishable && <Button onClick={() => setDialog('pull-request')}><GitPullRequest aria-hidden="true"/>{openPullRequest}</Button>}
    {run.landable && <Button variant={pullRequest || run.publishable ? 'outline' : 'default'} onClick={() => setDialog('land')}><GitMerge aria-hidden="true"/>Land on a branch</Button>}
    {dialog === 'land' && <LandDialog runs={[run]} onClose={close}/>}
    {dialog === 'pull-request' && <PullRequestDialog runs={[run]} onClose={close}/>}
  </div>;
}
