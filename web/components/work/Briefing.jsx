import { Link } from '@/lib/workspace';
import { activityAt, askOf } from '@/lib/board.mjs';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { filterSort, textMatches } from '@/lib/list-view.mjs';

const sorts = [
  { value: 'recent', label: 'Latest first', compare: (a, b) => activityAt(b) - activityAt(a) },
  { value: 'name', label: 'Title', compare: (a, b) => a.title.localeCompare(b.title) },
];

export function Briefing({ view, filter, choose }) {
  const groups = [
    ['decision', 'Needs you'], ['active', 'Active'], ['queued', 'Queued'],
    ['review', 'Ready for review'], ['todo', 'Saved'], ['completed', 'Completed'],
  ];
  const attention = view.decision.find(entry => entry.state !== 'paused');
  const controls = useListControls(sorts);
  const results = [...view.decision, ...view.review].filter(entry => entry.latest?.excerpt);
  const rows = filterSort(results, { query: controls.query, compare: controls.compare,
    matches: (entry, q) => textMatches([entry.title, entry.latest.excerpt, entry.latest.project?.name], q) });
  const page = usePage(rows, 12, controls.query + controls.sort);
  return <section className="home-brief" aria-label="Briefing">
    <div className="desk-tools">
      <button type="button" aria-pressed={!filter} onClick={() => choose('')}>All tasks</button>
      {groups.map(([key, name]) => <button type="button" key={key} aria-pressed={filter === key}
        onClick={() => choose(filter === key ? '' : key)}>
        <span className={'board-dot state-' + key}/>{name} <b>{view[key].length}</b>
      </button>)}
    </div>
    {attention && <Link className="brief-focus" href={'/runs/' + attention.latest.id}>
      <strong>{attention.title}</strong> {askOf(attention.latest).text || 'Open decision'}
    </Link>}
    {results.length > 0 && <details>
      <summary>Answers and review findings · {results.length}</summary>
      <div className="desk-tools"><ListControls controls={controls} sorts={sorts} searchLabel="Search results"/><Pager paged={page}/></div>
      {page.items.map(({ key, title, latest }) => <Link key={key} className="brief-result" href={'/runs/' + latest.id}>
        <strong>{title}</strong><span>{latest.excerpt}</span>
      </Link>)}
      {!rows.length && <p>No matching results.</p>}
    </details>}
  </section>;
}
