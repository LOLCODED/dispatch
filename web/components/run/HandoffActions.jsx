import { useEffect, useRef, useState } from 'react';
import { ArrowUpToLine, CircleCheck, GitMerge, GitPullRequest, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { SplitButton } from '@/components/ui/split-button';
import { LandDialog } from '@/components/LandDialog';
import { PullRequestDialog } from '@/components/PullRequestDialog';
import { pushLabel } from '@/lib/push-label.mjs';
import { useAction } from '@/lib/use-action';
import { api, Link, navigate } from '@/lib/workspace';

const openPullRequest = 'Open draft pull request';

function PushChoice({ run, onPullRequest }) {
  const { busy, error, perform } = useAction(), [refused, refuse] = useState(false);
  const push = () => run.pushOff ? refuse(true) : perform(async () => { await api('/api/landings', { runIds: [run.id], push: true }); });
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
    {refused && run.pushOff ? <PushOff off={run.pushOff}/> : <Problem>{error}</Problem>}
  </>;
}

function PushOff({ off }) {
  const place = `/admin/projects/${off.projectId}#extras/${off.connector}/${off.action}`;
  return <Notice kind="problem" title={`Pushing is turned off for ${off.name}`} actions={<NoticeAction kind="problem" onClick={() => navigate(place)}>Show the switch</NoticeAction>}>Nothing was pushed. You can turn it on for {off.repository}.</Notice>;
}

export function PushedState({ run }) {
  const { commit, commitUrl, target, linked = [] } = run.landed, sha = (commit ?? linked[0]?.commit)?.slice(0, 8);
  return <p className="run-pushed" role="status"><CircleCheck aria-hidden="true"/><strong>Pushed to {target ?? linked[0]?.target}</strong>
    {commitUrl ? <a href={commitUrl} target="_blank" rel="noopener"><code>{sha}</code></a> : <code>{sha}</code>}</p>;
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
  if (run.landed?.pushed) return <PushedState run={run}/>;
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
