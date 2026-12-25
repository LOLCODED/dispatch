import { SkeletonLines } from '@/components/ui/skeleton';
import { there } from '@/lib/there.mjs';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { DiffView } from '@/components/DiffView';
import { IconButton, Tooltip } from '@/components/IconButton';
import { terminal } from '@/lib/workspace';
import { agentName } from '@/lib/providers.mjs';

function DiffActions({ run, working, reload, raw }) {
  return <>
    {working && <Tooltip label={`Live · updates as ${agentName(run)} edits`}><span className="live-dot" tabIndex={0} aria-label="Live diff"/></Tooltip>}
    <IconButton label="Refresh diff" icon={RefreshCw} onClick={reload}/>
    {raw && <IconButton label="Open raw patch" icon={ArrowUpRight} href={raw} target="_blank" rel="noopener"/>}
  </>;
}

export function DiffTile({ run, live, onReference, raw = there(`/api/runs/${run.id}/diff`) }) {
  const { diff, error, reload } = live, working = !terminal.has(run.status);
  const actions = <DiffActions run={run} working={working} reload={reload} raw={raw}/>;
  if (!diff) return <div className="diff-tile"><div className="diff-toolbar"><span className="diff-file-name muted">{error && !error.startsWith('No live workspace') ? error : working && 'Waiting for the workspace…'}</span>{actions}</div>{!error && !working && <SkeletonLines className="diff-loading" label="Reading the changes" lines={10}/>}</div>;
  return <div className="diff-tile">
    {diff.stale && <p className="error">The workspace has changed since this evidence was recorded.</p>}
    <DiffView key={run.id} patch={diff.diff} onReference={onReference} actions={actions}/>
  </div>;
}
