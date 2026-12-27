import { useEffect, useState } from 'react';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { Problem } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { filterSort, textMatches } from '@/lib/list-view.mjs';
import { api, Link, useWorkspace } from '@/lib/workspace';
import { workflowSources } from '../../../src/workflow-definition.mjs';

export const checkDate = at => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const sorts = [{ value: 'recent', label: 'Latest first' }, { value: 'oldest', label: 'Oldest first', compare: (a, b) => a.at - b.at }];

export function RecentChecks({ groups, scope }) {
  const { state } = useWorkspace();
  const controls = useListControls(sorts);
  const activity = (state.activity ?? []).filter(item => !scope || item.project === scope.id || scope.projectIds.includes(item.project));
  const results = filterSort(activity, { query: controls.query, compare: controls.compare,
    matches: (item, q) => textMatches([item.message, workflowSources[item.source]?.label], q) });
  const page = usePage(results, 8, controls.query + controls.sort + scope?.id);
  if (!activity.length) return null;
  return <details className="workflow-help">
    <summary>Recent checks · {activity.length}</summary>
    <div className="desk-tools"><ListControls controls={controls} sorts={sorts} searchLabel="Search checks"/><Pager paged={page}/></div>
    {!results.length && <p>No matching checks.</p>}
    {page.items.map(item => <div key={item.id} className="desk-row">
      <small>{new Date(item.at).toLocaleString()} · {item.project === 'all' ? 'Global' :
        groups.find(g => g.id === item.project)?.name ?? state.projects.find(p => p.id === item.project)?.name ?? 'Earlier workspace'} · {workflowSources[item.source]?.label}</small>
      {item.run ? <Link href={'/runs/' + item.run}>{item.message}</Link> : item.message}
    </div>)}
  </details>;
}

export function HistoryList({ owner, last }) {
  const [rows, set] = useState(null), [error, fail] = useState('');
  const controls = useListControls(sorts);
  useEffect(() => {
    const controller = new AbortController();
    api('/api/director/history?owner=' + encodeURIComponent(owner), undefined, controller.signal)
      .then(set).catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [owner, last]);
  const results = filterSort(rows ?? [], { query: controls.query, compare: controls.compare, matches: (item, q) => textMatches([item.message], q) });
  const page = usePage(results, 6, controls.query + controls.sort);
  if (error) return <Problem>{error}</Problem>;
  if (!rows) return <SkeletonRows label="Reading the history"/>;
  if (!rows.length) return <p>No checks recorded yet.</p>;
  return <div className="workflow-history">
    <div className="desk-tools"><ListControls controls={controls} sorts={sorts} searchLabel="Search workflow history"/><Pager paged={page}/></div>
    {page.items.map(r => <div className="desk-row" key={r.id}>
      <small>{checkDate(r.at)}</small>{r.run ? <Link href={'/runs/' + r.run}>{r.message}</Link> : r.message}
    </div>)}
    {!results.length && <p>No matching checks.</p>}
  </div>;
}
