import { useState } from 'react';
import { GitMerge, GitPullRequest } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LandDialog } from '@/components/LandDialog';
import { PullRequestDialog } from '@/components/PullRequestDialog';

export function HandoffActions({ run }) {
  const [dialog, setDialog] = useState(null), close = () => setDialog(null);
  if (run.supersededBy || run.handingOff || (!run.landable && !run.publishable && !run.delivery?.pr?.url)) return null;
  const pullRequest = run.delivery?.pr?.url;
  return <div className="run-review-actions" role="group" aria-label="Next step">
    {pullRequest ? <Button asChild><a href={pullRequest} target="_blank" rel="noopener"><GitPullRequest aria-hidden="true"/>View pull request</a></Button>
      : run.publishable && <Button onClick={() => setDialog('pull-request')}><GitPullRequest aria-hidden="true"/>Open draft pull request</Button>}
    {run.landable && <Button variant={pullRequest || run.publishable ? 'outline' : 'default'} onClick={() => setDialog('land')}><GitMerge aria-hidden="true"/>Land on a branch</Button>}
    {dialog === 'land' && <LandDialog runs={[run]} onClose={close}/>}
    {dialog === 'pull-request' && <PullRequestDialog runs={[run]} onClose={close}/>}
  </div>;
}
