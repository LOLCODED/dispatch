import { useMemo } from 'react';
import { ArrowUpRight, LoaderCircle, Plug } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { Button } from '@/components/ui/button';
import { Notice, NoticeAction, Problem } from '@/components/ui/notice';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';

const act = (run, item) => api(`/api/runs/${run.id}/result-action`, { id: item.id });

function ResultButton({ run, item }) {
  const { busy, error, perform } = useAction(), Icon = useMemo(() => connectorIcon(item.icon, Plug), [item.icon]);
  const running = item.state === 'running';
  return <>
    <Button variant="outline" disabled={busy || running || Boolean(run.handingOff)} aria-busy={running} onClick={() => perform(() => act(run, item))}>
      {running ? <LoaderCircle className="result-action-working" aria-hidden="true"/> : <Icon size={16} aria-hidden="true"/>}{item.label}{running && '…'}
    </Button>
    <Problem>{error}</Problem>
  </>;
}

// What plugins offer to do with a finished change, next to push and pull request.
export function ResultButtons({ run }) {
  const items = (run.resultActions ?? []).filter(({ state }) => ['offered', 'running'].includes(state));
  return items.length > 0 && <div className="run-review-actions" role="group" aria-label="From your plugins">{items.map(item => <ResultButton key={item.id} run={run} item={item}/>)}</div>;
}

const OutsideLink = ({ link, kind, secondary }) => link && <NoticeAction kind={kind} secondary={secondary} asChild><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label}<ArrowUpRight aria-hidden="true"/></a></NoticeAction>;

function Failed({ run, item }) {
  const { busy, error, perform } = useAction();
  return <Notice kind="problem" title={`${item.label} did not work`} actions={<>
    <OutsideLink link={item.link} kind="problem" secondary/>
    <NoticeAction kind="problem" disabled={busy} onClick={() => perform(() => act(run, item))}>Try again</NoticeAction>
  </>}>{error || item.reason}</Notice>;
}

export function ResultOutcomes({ run }) {
  return (run.resultActions ?? []).map(item => item.state === 'failed' ? <Failed key={item.id} run={run} item={item}/>
    : item.state === 'done' && <Notice key={item.id} kind="result" title={item.title} actions={<OutsideLink link={item.link} kind="result"/>}>{item.detail}</Notice>);
}
