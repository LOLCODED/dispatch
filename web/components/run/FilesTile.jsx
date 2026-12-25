import { SkeletonRows } from '@/components/ui/skeleton';
import { useMemo, useState } from 'react';
import { parseDiff } from '@/lib/diff.mjs';
import { DiffView } from '@/components/DiffView';
import { ListControls, Pager, useListControls, usePage } from '@/components/ListControls';
import { byText, filterSort, textMatches } from '@/lib/list-view.mjs';

const sorts = [{ value: 'patch', label: 'Patch order' }, { value: 'name', label: 'Path', compare: byText(file => file.name) }];
export function FilesTile({ live, onReference }) {
  const [path, choose] = useState('');
  const controls = useListControls(sorts);
  const patch = live.diff?.diff;
  const files = useMemo(() => parseDiff(patch), [patch]);
  const matches = filterSort(files, { query: controls.query, compare: controls.compare, matches: (file, query) => textMatches([file.name], query) });
  const page = usePage(matches, 12, controls.query + controls.sort);
  if (live.error) return <p role="alert">{live.error}</p>;
  if (!live.diff) return <SkeletonRows label="Reading changed files"/>;
  return <section className="changed-files">
    {live.diff.stale && <p className="error">The workspace has changed since this evidence was recorded.</p>}
    {path && files.some(file => file.name === path) ? <>
      <button onClick={() => choose('')}>← Changed files</button>
      <DiffView patch={patch} file={path} onReference={onReference}/>
    </> : <>
      <ListControls controls={controls} sorts={sorts} searchLabel="Search changed files"/>
      {!matches.length && <p>No matching changes.</p>}
      {page.items.map(file => <button key={file.name} onClick={() => choose(file.name)}>
        <span>{file.name}</span><small>+{file.additions} −{file.deletions}</small>
      </button>)}
      <Pager paged={page}/>
    </>}
  </section>;
}
